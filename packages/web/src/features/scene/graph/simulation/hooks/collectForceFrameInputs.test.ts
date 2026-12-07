import { beforeEach, describe, expect, it, vi } from "vitest";

import { collectForceFrameInputs, getCurrentTreeFrameLayout } from "./collectForceFrameInputs";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { setLiveGrouping, setGroupingFlag } from "@/entities/query/command/groupingCommands";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { BUILT_IN_PRESETS, resolvePresetForceSpecs } from "@/features/scene/graph/simulation/domain/presets";
import { HEIGHT_BY_STRENGTH, heightLayoutFor } from "@/features/scene/graph/simulation/lib/heightBy";
import {
  buildTreeFrameLayout,
  getTreeLayoutMetaFromSpecs,
} from "@/features/scene/graph/simulation/lib/hierarchy/treeFrameLayout";
import { placedTargets } from "@/features/scene/graph/simulation/lib/placedLayout";
import { useSimulationConfigStore, type HeightBy } from "@/shared/store";

type CollectArgs = Parameters<typeof collectForceFrameInputs>[0];

const nodes = [
  { id: "file", label: "a.ts", type: "code", properties: { source_file: "src/a.ts" } },
  { id: "klass", label: "A", type: "code", properties: { source_file: "src/a.ts" } },
  { id: "method", label: "run", type: "code", properties: { source_file: "src/a.ts" } },
  { id: "other", label: "b.ts", type: "code", properties: { source_file: "src/lib/b.ts" } },
];
const links = [
  { id: "l1", source: "file", target: "klass", type: "contains" },
  { id: "l2", source: "klass", target: "method", type: "method" },
  { id: "l3", source: "method", target: "other", type: "calls" },
];

const presetSpecs = (id: string) =>
  resolvePresetForceSpecs(BUILT_IN_PRESETS.find((preset) => preset.id === id)!, null, 3);

interface Projection {
  nodes: typeof nodes;
  links: typeof links;
  structureVersion: number;
  topologyVersion: number;
}

/** A brain that reads its nodes and links off `projection`, as it stands at each read. */
const brainOver = (projection: Projection) =>
  ({
    getNodeAttributes: (id: string) => projection.nodes.find((node) => node.id === id),
    // Tree mode with nothing arranging reads the key vocabulary off the graph (#119).
    graph: {
      get order() {
        return projection.nodes.length;
      },
      forEachNode: (visit: (id: string, attrs: unknown) => void) =>
        projection.nodes.forEach((node) => visit(node.id, node)),
      forEachEdge: (visit: (key: string, attrs: unknown, source: string, target: string) => void) =>
        projection.links.forEach((link) => visit(link.id, link, link.source, link.target)),
    },
    get topologyVersion() {
      return projection.topologyVersion;
    },
  }) as unknown as CollectArgs["brain"];

const collect = ({
  layoutMode,
  projection,
  brain = brainOver(projection),
  releaseHeldNodes = () => {},
}: {
  layoutMode: string;
  projection: Projection;
  /** The same brain across calls, for what is remembered per brain. */
  brain?: CollectArgs["brain"];
  releaseHeldNodes?: () => void;
}) =>
  collectForceFrameInputs({
    sim: { nodes: () => projection.nodes } as unknown as CollectArgs["sim"],
    projectionRef: { current: projection } as unknown as CollectArgs["projectionRef"],
    brain,
    runtime: {
      enabled: true,
      layoutMode,
      nodeLookup: new Map(projection.nodes.map((node) => [node.id, node])),
      setLastAppliedForceSpecs: () => {},
    } as unknown as CollectArgs["runtime"],
    config: {
      isDragActive: false,
      isGravitySinkDragActive: false,
      forceSpecs: presetSpecs(layoutMode === "tree" || layoutMode === "placed" ? layoutMode : "cluster"),
      simulationWarmRequests: new Map(),
      getActiveForceOverlayContributions: () => [],
      releaseHeldNodes,
    } as unknown as CollectArgs["config"],
  })!;

describe("collectForceFrameInputs in Tree mode", () => {
  it("feeds the tree's node targets through the cluster-target channel and keeps the tree", () => {
    const projection = { nodes, links, structureVersion: 1, topologyVersion: 1 };
    const collected = collect({ layoutMode: "tree", projection });
    const expected = buildTreeFrameLayout({
      nodes,
      links,
      meta: getTreeLayoutMetaFromSpecs(presetSpecs("tree")),
      // What the scene's key vocabulary reads off these nodes with nothing arranging (#119).
      config: { pathField: "source_file", containmentRelations: ["contains", "method"] },
    });

    expect(collected.treeLayout).not.toBeNull();
    expect(collected.clusterNodePositions).toBe(collected.treeLayout!.layout.targets);
    expect([...collected.clusterNodePositions.entries()].sort()).toEqual(
      [...expected.layout.targets.entries()].sort(),
    );
    // The subtree spheres stay reachable for group shells.
    expect(collected.treeLayout!.layout.subtreeRadius.size).toBeGreaterThan(nodes.length);
    expect(collected.treeLayout!.layout.centreOf.has(collected.treeLayout!.hierarchy.rootId)).toBe(true);
  });

  it("holds the tree's edges and containment links, and leans the cross-links (#116)", () => {
    const projection = { nodes, links, structureVersion: 2, topologyVersion: 1 };
    const collected = collect({ layoutMode: "tree", projection });
    const holding = collected.linkHolding!;
    expect(holding.holds("file", "klass", "contains")).toBe(true);
    expect(holding.holds("klass", "method", "method")).toBe(true);
    expect(holding.holds("method", "other", "calls")).toBe(false);
    // A holding link keeps the length the tree gives it.
    const targets = collected.treeLayout!.layout.targets;
    const a = targets.get("file")!;
    const b = targets.get("klass")!;
    expect(holding.restLengthOf!("file", "klass", true)).toBeCloseTo(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z));
  });

  it("recomputes the tree only when the topology changes", () => {
    const projection = { nodes, links, structureVersion: 10, topologyVersion: 4 };
    const first = collect({ layoutMode: "tree", projection });
    const again = collect({ layoutMode: "tree", projection });
    expect(again.treeLayout).toBe(first.treeLayout);
    expect(again.clusterTargetsSignature).toBe(first.clusterTargetsSignature);

    projection.structureVersion += 1;
    const afterChange = collect({ layoutMode: "tree", projection });
    expect(afterChange.treeLayout).not.toBe(first.treeLayout);
    // A rebuilt tree must reach the worker's x/y/z forces, which read targets once.
    expect(afterChange.clusterTargetsSignature).not.toBe(first.clusterTargetsSignature);
  });

  it("leaves the other modes on the cluster layout, with no tree", () => {
    const collected = collect({
      layoutMode: "cluster",
      projection: { nodes, links, structureVersion: 1, topologyVersion: 1 },
    });
    expect(collected.treeLayout).toBeNull();
    // Cluster sorts by the scene's default category (#119): the kind here, as every node is `code`.
    expect(collected.clusterTargetsSignature).toBe("cluster:category:kind");
    expect([...collected.clusterNodePositions.keys()].sort()).toEqual(["file", "klass", "method", "other"]);
  });

  it("keeps the tree the forces pull toward readable outside the frame, for group shells", () => {
    const projection = { nodes, links, structureVersion: 20, topologyVersion: 1 };
    const tree = collect({ layoutMode: "tree", projection });
    expect(getCurrentTreeFrameLayout()).toBe(tree.treeLayout);

    collect({ layoutMode: "cluster", projection });
    expect(getCurrentTreeFrameLayout()).toBeNull();
  });
});

describe("collectForceFrameInputs in Real places mode", () => {
  const placedNodes = nodes.map((node, index) => ({
    ...node,
    properties: { ...node.properties, position: [index * 0.1, 0, -index * 0.05] },
  }));

  it("feeds each node's own place through the cluster-target channel, with no tree", () => {
    const projection = { nodes: placedNodes, links, structureVersion: 30, topologyVersion: 1 };
    const collected = collect({ layoutMode: "placed", projection } as Parameters<typeof collect>[0]);
    expect(collected.treeLayout).toBeNull();
    expect(collected.clusterNodePositions).toEqual(placedTargets(placedNodes, { links }));
  });

  it("gives the worker new targets when the scene's topology changes", () => {
    const first = collect({
      layoutMode: "placed",
      projection: { nodes: placedNodes, links, structureVersion: 31, topologyVersion: 1 },
    } as Parameters<typeof collect>[0]);
    const again = collect({
      layoutMode: "placed",
      projection: { nodes: placedNodes, links, structureVersion: 31, topologyVersion: 2 },
    } as Parameters<typeof collect>[0]);
    expect(first.clusterTargetsSignature).toMatch(/^placed:/);
    expect(again.clusterTargetsSignature).not.toBe(first.clusterTargetsSignature);
  });

  // #185: on a Dataset with no places (the Graphify sample) Real places gave no node a target, so
  // its x/y/z pulled every node onto the origin, with charge, links and collide off to part them.
  it("lays a Dataset with nothing to place out like Force, never pulling it onto the origin (#185)", () => {
    const projection = { nodes, links, structureVersion: 32, topologyVersion: 1 };
    const collected = collect({ layoutMode: "placed", projection });
    expect(collected.currentMode).toBe("force");
    expect(collected.baseSpecsFromStore).toEqual(presetSpecs("force"));
    expect(collected.clusterTargetsSignature).not.toMatch(/^placed:/);
    const pulls = collected.baseSpecsFromStore.filter((spec) => ["x", "y", "z"].includes(spec.id));
    expect(pulls.every((spec) => !spec.enabled)).toBe(true);
  });

  it("keeps Real places when a single node has a place", () => {
    const onePlaced = nodes.map((node, index) =>
      index === 0 ? { ...node, properties: { ...node.properties, position: [1, 2, 3] } } : node,
    );
    const projection = { nodes: onePlaced, links, structureVersion: 33, topologyVersion: 1 };
    const collected = collect({ layoutMode: "placed", projection } as Parameters<typeof collect>[0]);
    expect(collected.currentMode).toBe("placed");
    expect(collected.clusterTargetsSignature).toMatch(/^placed:/);
  });

  // The fallback holds a dropped node where it rests, as Force does (#109). Real places taking
  // over is a new layout: a node still held would sit outside it, never springing to its place.
  it("lets go of the nodes a drag held once a place arrives and Real places takes over (#185)", () => {
    const projection: Projection = { nodes, links, structureVersion: 34, topologyVersion: 1 };
    const brain = brainOver(projection);
    const held = () => [...useSimulationConfigStore.getState().heldNodeIds];
    const releaseHeldNodes = vi.fn(() => useSimulationConfigStore.getState().releaseHeldNodes());
    const frame = () => collect({ layoutMode: "placed", projection, brain, releaseHeldNodes });

    expect(frame().currentMode).toBe("force");
    // A node is dragged and dropped in the fallback: it is held where it rests.
    useSimulationConfigStore.getState().beginNodeDrag(new Set(["klass"]));
    useSimulationConfigStore.getState().endNodeDrag({ hold: true });
    expect(frame().currentMode).toBe("force");
    expect(releaseHeldNodes).not.toHaveBeenCalled();
    expect(held()).toEqual(["klass"]);

    // A Dataset with places joins the Scene.
    projection.nodes = [
      ...nodes,
      { id: "part", label: "Part", type: "Part", properties: { position: [1, 2, 3] } } as unknown as (typeof nodes)[number],
    ];
    projection.topologyVersion = 2;
    expect(frame().currentMode).toBe("placed");
    expect(releaseHeldNodes).toHaveBeenCalledTimes(1);
    expect(held()).toEqual([]);

    // Once: Real places itself holds nothing, so later frames have nothing to let go.
    expect(frame().currentMode).toBe("placed");
    expect(releaseHeldNodes).toHaveBeenCalledTimes(1);
  });

  it("lets go of nothing when Real places had places from the start, or another layout is picked", () => {
    const placed: Projection = {
      nodes: nodes.map((node, index) =>
        index === 0 ? { ...node, properties: { ...node.properties, position: [1, 2, 3] } } : node,
      ) as typeof nodes,
      links,
      structureVersion: 35,
      topologyVersion: 1,
    };
    const releaseHeldNodes = vi.fn();
    collect({ layoutMode: "placed", projection: placed, brain: brainOver(placed), releaseHeldNodes });

    // The fallback, then a preset switch (which lets go of held nodes itself), then back.
    const bare: Projection = { nodes, links, structureVersion: 36, topologyVersion: 1 };
    const brain = brainOver(bare);
    collect({ layoutMode: "placed", projection: bare, brain, releaseHeldNodes });
    collect({ layoutMode: "cluster", projection: bare, brain, releaseHeldNodes });
    bare.nodes = placed.nodes;
    bare.topologyVersion = 2;
    collect({ layoutMode: "placed", projection: bare, brain, releaseHeldNodes });
    expect(releaseHeldNodes).not.toHaveBeenCalled();
  });
});

describe("collectForceFrameInputs arranges by the Arrange Grouping (#124)", () => {
  type Brain = ReturnType<typeof createGraphologyBrain>;
  /** Two folders, two communities across them, 3+ nodes per folder and community. */
  const arrangedScene = () => {
    const brain = createGraphologyBrain();
    const sceneNodes: Array<{ id: string; label: string; type: string; properties: Record<string, unknown> }> = [];
    const place = (id: string, folder: string, community: number) => {
      const properties = { source_file: `src/${folder}/${id}.ts`, community };
      brain.mutate.addNode(id, { id, label: id, type: "code", active: true, properties });
      sceneNodes.push({ id, label: id, type: "code", properties });
    };
    for (const id of ["a1", "a2", "a3"]) place(id, "app", 1);
    for (const id of ["b1", "b2", "b3"]) place(id, "app", 2);
    for (const id of ["c1", "c2", "c3"]) place(id, "lib", 1);
    for (const id of ["d1", "d2", "d3"]) place(id, "lib", 2);
    return { brain, sceneNodes };
  };

  const argsOf = (brain: Brain, sceneNodes: Array<{ id: string }>, layoutMode: string, version: number): CollectArgs => ({
      sim: { nodes: () => sceneNodes } as unknown as CollectArgs["sim"],
      projectionRef: {
        current: { nodes: sceneNodes, links: [], structureVersion: version, topologyVersion: 1 },
      } as unknown as CollectArgs["projectionRef"],
      brain: brain as unknown as CollectArgs["brain"],
      runtime: {
        enabled: true,
        layoutMode,
        nodeLookup: new Map(sceneNodes.map((node) => [node.id, node])),
        setLastAppliedForceSpecs: () => {},
      } as unknown as CollectArgs["runtime"],
      config: {
        isDragActive: false,
        isGravitySinkDragActive: false,
        forceSpecs: presetSpecs(layoutMode === "tree" || layoutMode === "force" ? layoutMode : "cluster"),
        simulationWarmRequests: new Map(),
        getActiveForceOverlayContributions: () => [],
        dimensionality: 3,
      } as unknown as CollectArgs["config"],
    });
  const collectOn = (brain: Brain, sceneNodes: Array<{ id: string }>, layoutMode: string, version: number) =>
    collectForceFrameInputs(argsOf(brain, sceneNodes, layoutMode, version))!;

  const parentLabelOf = (collected: ReturnType<typeof collectOn>, id: string) => {
    const hierarchy = collected.treeLayout!.hierarchy;
    return hierarchy.anchors.get(hierarchy.parentOf.get(id)!)?.label;
  };

  beforeEach(() => useNamedQueryStore.getState().clear());

  it("Tree follows the Arrange Grouping: folders for group by folder, communities for group by community", () => {
    const { brain, sceneNodes } = arrangedScene();
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    const byFolder = collectOn(brain, sceneNodes, "tree", 100);
    // No node is its file's node here, so each file is a stand-in anchor under its folder.
    const fileAnchor = byFolder.treeLayout!.hierarchy.parentOf.get("a1")!;
    expect(byFolder.treeLayout!.hierarchy.anchors.get(byFolder.treeLayout!.hierarchy.parentOf.get(fileAnchor)!)?.label).toBe(
      "app",
    );

    setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    const byCommunity = collectOn(brain, sceneNodes, "tree", 100);
    expect(byCommunity.treeLayout).not.toBe(byFolder.treeLayout);
    expect(parentLabelOf(byCommunity, "a1")).toBe(parentLabelOf(byCommunity, "c1"));
    expect(parentLabelOf(byCommunity, "a1")).not.toBe(parentLabelOf(byCommunity, "b1"));
    // A switch must reach the worker's axis forces, which read targets once.
    expect(byCommunity.clusterTargetsSignature).not.toBe(byFolder.clusterTargetsSignature);
  });

  it("Cluster sorts by the default category with nothing arranging, and packs the Arrange Grouping's Groups with one (#116)", () => {
    const { brain, sceneNodes } = arrangedScene();
    const spread = (collected: ReturnType<typeof collectOn>, a: string, b: string) => {
      const p = collected.clusterNodePositions.get(a)!;
      const q = collected.clusterNodePositions.get(b)!;
      return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
    };
    // Every node is `code`, so the default category is community (#119): a1 and c1 share one.
    const byCategory = collectOn(brain, sceneNodes, "cluster", 200);
    expect(spread(byCategory, "a1", "b1")).toBeGreaterThan(600);
    expect(spread(byCategory, "a1", "b1")).toBeGreaterThan(spread(byCategory, "a1", "c1"));
    expect(byCategory.clusterTargetsSignature).toBe("cluster:category:community");
    expect(byCategory.linkHolding).toBeNull();

    // Group by folder: every node is under `src`, but the territories draw its sub-folders, and
    // so does Cluster now: `src/app` and `src/lib` each fill their own disc, on the plane.
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    const byFolder = collectOn(brain, sceneNodes, "cluster", 200);
    expect(spread(byFolder, "a1", "c1")).toBeGreaterThan(spread(byFolder, "a1", "b1"));
    expect(spread(byFolder, "c1", "d1")).toBeLessThan(spread(byFolder, "b1", "d1"));
    expect(byFolder.clusterNodePositions.get("a1")!.z).toBe(0);
    expect(byFolder.clusterTargetsSignature).not.toBe(byCategory.clusterTargetsSignature);
    // Links inside a Group hold; links between Groups lean.
    expect(byFolder.linkHolding!.holds("a1", "b1", null)).toBe(true);
    expect(byFolder.linkHolding!.holds("a1", "c1", null)).toBe(false);

    setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    const byCommunity = collectOn(brain, sceneNodes, "cluster", 200);
    expect(spread(byCommunity, "a1", "b1")).toBeGreaterThan(spread(byCommunity, "a1", "c1"));
    expect(byCommunity.clusterTargetsSignature).not.toBe(byFolder.clusterTargetsSignature);
    expect(byCommunity.linkHolding!.key).not.toBe(byFolder.linkHolding!.key);
  });

  it("Cluster packs the Grouping the territories draw when Arrange is off; Force stays plain (#116)", () => {
    const { brain, sceneNodes } = arrangedScene();
    const line = setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    setGroupingFlag(line.id, "arrange", false);
    const cluster = collectOn(brain, sceneNodes, "cluster", 210);
    expect(cluster.clusterTargetsSignature).toContain(line.id);
    expect(cluster.linkHolding).not.toBeNull();
    const force = collectOn(brain, sceneNodes, "force", 210);
    expect(force.linkHolding).toBeNull();
  });

  it("the cohesion knob scales Cluster's pull, and softens its z when it packs Groups (#116)", () => {
    const { brain, sceneNodes } = arrangedScene();
    const strengthOf = (collected: ReturnType<typeof collectOn>, id: string) =>
      (
        collected.overlayContributions.flatMap((overlay) => overlay.patches ?? []).find((patch) => patch.id === id)
          ?.params as { strength: number } | undefined
      )?.strength;
    const tight = collectForceFrameInputs({
      ...argsOf(brain, sceneNodes, "cluster", 220),
      config: { ...argsOf(brain, sceneNodes, "cluster", 220).config, groupCohesion01: 1 } as CollectArgs["config"],
    })!;
    expect(strengthOf(tight, "x")).toBeCloseTo(0.25 * 1.8);
    setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    const grouped = collectOn(brain, sceneNodes, "cluster", 221);
    expect(strengthOf(grouped, "x")).toBeCloseTo(0.25);
    expect(strengthOf(grouped, "z")).toBeLessThan(0.25 / 4);
  });

  describe("Force with an Arrange Grouping (controller ruling)", () => {
    const pullPatches = (collected: ReturnType<typeof collectOn>) =>
      collected.overlayContributions.flatMap((overlay) => overlay.patches ?? []).filter((patch) => ["x", "y", "z"].includes(patch.id));

    it("pulls softly toward packed Group anchors through the cluster-target channel", () => {
      const { brain, sceneNodes } = arrangedScene();
      setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
      const collected = collectOn(brain, sceneNodes, "force", 300);
      expect(pullPatches(collected).map((patch) => [patch.id, patch.enabled])).toEqual([
        ["x", true],
        ["y", true],
        ["z", true],
      ]);
      const target = (id: string) => collected.clusterNodePositions.get(id)!;
      // Members of one Group share an anchor; the two Groups' anchors differ.
      expect(target("a1")).toEqual(target("c1"));
      expect(target("a1")).not.toEqual(target("b1"));
      expect(collected.clusterTargetsSignature).toMatch(/^force:/);
      expect(collected.treeLayout).toBeNull();
    });

    it("holds the links inside a Group and leans the links between Groups (#116)", () => {
      const { brain, sceneNodes } = arrangedScene();
      setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
      const collected = collectOn(brain, sceneNodes, "force", 303);
      expect(collected.linkHolding!.holds("a1", "c1", "calls")).toBe(true);
      expect(collected.linkHolding!.holds("a1", "b1", "calls")).toBe(false);
    });

    it("turning Arrange off returns Force to plain Force: no pull, no targets signature", () => {
      const { brain, sceneNodes } = arrangedScene();
      const line = setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
      setGroupingFlag(line.id, "arrange", false);
      const collected = collectOn(brain, sceneNodes, "force", 301);
      expect(pullPatches(collected)).toEqual([]);
      expect(collected.clusterTargetsSignature).toBe("");
    });

    it("leaves Tree on the tree layout, with no Force pull", () => {
      const { brain, sceneNodes } = arrangedScene();
      setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
      const collected = collectOn(brain, sceneNodes, "tree", 302);
      expect(collected.treeLayout).not.toBeNull();
      expect(collected.clusterNodePositions).toBe(collected.treeLayout!.layout.targets);
      expect(pullPatches(collected)).toEqual([]);
    });
  });
});


describe("collectForceFrameInputs with Height by (semantra/obsidian-demo/145)", () => {
  /** A hub linked to ten notes, one note on its own; every node carries a rating. */
  const scene = () => {
    const brain = createGraphologyBrain();
    const sceneNodes: Array<{ id: string }> = [];
    const add = (id: string, rating: number) => {
      brain.mutate.addNode(id, { id, label: id, type: "note", active: true, properties: { rating } });
      sceneNodes.push({ id });
    };
    add("hub", 50);
    for (let index = 0; index < 10; index += 1) {
      add(`n${index}`, index);
      brain.mutate.addEdge(`l${index}`, "hub", `n${index}`, { id: `l${index}`, type: "links_to" } as never);
    }
    add("alone", 0);
    return { brain, sceneNodes };
  };

  const collectWith = (heightBy: HeightBy | null) => {
    const { brain, sceneNodes } = scene();
    return {
      brain,
      collected: collectForceFrameInputs({
        sim: { nodes: () => sceneNodes } as unknown as CollectArgs["sim"],
        projectionRef: {
          current: { nodes: sceneNodes, links: [], structureVersion: 1, topologyVersion: 1 },
        } as unknown as CollectArgs["projectionRef"],
        brain: brain as unknown as CollectArgs["brain"],
        runtime: {
          enabled: true,
          layoutMode: "force",
          nodeLookup: new Map(sceneNodes.map((node) => [node.id, node])),
          setLastAppliedForceSpecs: () => {},
        } as unknown as CollectArgs["runtime"],
        config: {
          isDragActive: false,
          isGravitySinkDragActive: false,
          forceSpecs: presetSpecs("force"),
          simulationWarmRequests: new Map(),
          getActiveForceOverlayContributions: () => [],
          dimensionality: 2,
          heightBy,
        } as unknown as CollectArgs["config"],
      })!,
    };
  };

  beforeEach(() => useNamedQueryStore.getState().clear());

  it("switches a strong y pull on over the preset, last, and pins each node's y to its band", () => {
    const { brain, collected } = collectWith({ by: "role" });
    const last = collected.overlayContributions.at(-1)!;
    expect(last.patches).toEqual([{ id: "y", enabled: true, params: { strength: HEIGHT_BY_STRENGTH } }]);
    const { yOf, bandOf } = heightLayoutFor(brain as never, { by: "role" });
    // Three Hubs at least: the hub and two of its notes; the rest are Linked.
    const linked = [...bandOf].find(([, level]) => level === 2)![0];
    expect(bandOf.get("hub")).toBe(5);
    expect(collected.clusterNodePositions.get("hub")!.y).toBe(yOf.get("hub"));
    expect(collected.clusterNodePositions.get("hub")!.y).toBeGreaterThan(collected.clusterNodePositions.get(linked)!.y);
    expect(collected.clusterNodePositions.get(linked)!.y).toBeGreaterThan(collected.clusterNodePositions.get("alone")!.y);
    expect(collected.clusterTargetsSignature).toContain("|height:role@");
    // The hub's links to Linked notes cross bands, so they lean rather than drag it down.
    expect(collected.linkHolding!.holds("hub", linked, "links_to")).toBe(false);
  });

  it("scales y by a number field, and leaves Force plain when it is off", () => {
    const { collected } = collectWith({ by: "field", field: "rating" });
    expect(collected.clusterNodePositions.get("hub")!.y).toBeGreaterThan(collected.clusterNodePositions.get("n9")!.y);
    expect(collected.clusterNodePositions.get("n9")!.y).toBeGreaterThan(collected.clusterNodePositions.get("n1")!.y);
    expect(collected.clusterTargetsSignature).toContain("|height:field:rating@");

    const off = collectWith(null).collected;
    expect(off.overlayContributions).toEqual([]);
    expect(off.clusterTargetsSignature).toBe("");
    expect(off.linkHolding).toBeNull();
  });
});
