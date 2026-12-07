import { readFileSync } from "node:fs";

import { readGraphFiles } from "@semantra/core";
import { describe, expect, it } from "vitest";

import { GRAPHIFY_HIERARCHY_CONFIG } from "./deriveHierarchy";
import { TREE_LAYOUT_GAP } from "./layoutTree";
import {
  buildTreeFrameLayout,
  createTreeFrameLayoutCache,
  DEFAULT_TREE_LAYOUT_META,
  getTreeLayoutMetaFromSpecs,
  TREE_MAX_ROOM,
  TREE_READABLE_SPAN,
  treeNodeRoom,
  treeRoomFor,
} from "./treeFrameLayout";

import { nodeDotRadius } from "@/features/scene/graph/view/Graph/Nodes/nodeConstants";
import { foldHubScale } from "@/features/scene/graph/view/Graph/Nodes/runtime/computeDegreeScale";

// The Graphify sample the app ships, read as a drop reads it.
const SAMPLE = readGraphFiles([
  {
    name: "graph.json",
    json: JSON.parse(
      readFileSync(
        new URL("../../../../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url),
        "utf8",
      ),
    ),
  },
]).result.payload;

const span = (targets: ReadonlyMap<string, { x: number; y: number; z: number }>) => {
  const sides = (["x", "y", "z"] as const).map((axis) => {
    const values = [...targets.values()].map((target) => target[axis]);
    return Math.max(...values) - Math.min(...values);
  });
  return Math.max(...sides);
};

// Scene-shaped records: brain attributes, with d3 free to swap link endpoints for node objects.
const nodes = [
  { id: "file", label: "a.ts", properties: { source_file: "src/a.ts", community: null } },
  { id: "klass", label: "A", properties: { source_file: "src/a.ts", community: 1 } },
  { id: "method", label: "run", properties: { source_file: "src/a.ts", community: 1 } },
];
const links = [
  { id: "l1", source: "file", target: "klass", type: "contains" },
  { id: "l2", source: nodes[1], target: nodes[2], type: "method" },
  { id: "l3", source: "method", target: "file", type: "calls" },
];
const config = GRAPHIFY_HIERARCHY_CONFIG;

describe("buildTreeFrameLayout", () => {
  it("reads paths from node properties and relations from link types, whatever the endpoint shape", () => {
    const { hierarchy, layout } = buildTreeFrameLayout({ nodes, links, meta: DEFAULT_TREE_LAYOUT_META, config });

    expect(hierarchy.parentOf.get("file")).toBe("folder:src");
    expect(hierarchy.parentOf.get("klass")).toBe("file");
    expect(hierarchy.parentOf.get("method")).toBe("klass");
    expect([...layout.targets.keys()].sort()).toEqual(["file", "klass", "method"]);
  });

  it("builds the hierarchy from the given config when one comes (the Arrange Grouping's)", () => {
    const { hierarchy } = buildTreeFrameLayout({
      nodes,
      links,
      meta: DEFAULT_TREE_LAYOUT_META,
      config: { groupPaths: new Map([["method", ["G"]]]), groupLabels: new Map([["G", "Runners"]]) },
    });
    expect(hierarchy.anchors.get(hierarchy.parentOf.get("method")!)?.label).toBe("Runners");
    // No path in this config: the file no longer sits under its folder.
    expect(hierarchy.parentOf.get("file")).not.toBe("folder:src");
  });

  it("uses the link distance for the shortest edge, opened up by the room a small tree gets", () => {
    const tight = buildTreeFrameLayout({ nodes, links, meta: { nodeRadius: 10, minEdge: 40 }, config });
    const loose = buildTreeFrameLayout({ nodes, links, meta: { nodeRadius: 10, minEdge: 120 }, config });
    const edge = (layout: typeof tight.layout) => {
      const a = layout.targets.get("klass")!;
      const b = layout.targets.get("method")!;
      return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    };

    // Three nodes are far under the readable span: the tree gets the most room.
    expect(edge(tight.layout)).toBeCloseTo(40 * TREE_MAX_ROOM, 6);
    expect(edge(loose.layout)).toBeCloseTo(120 * TREE_MAX_ROOM, 6);
  });

  it("at the tightest spacing, the shortest edge is exactly the link distance", () => {
    // Enough files that the tree is past the readable span, so nothing is opened up (room 1).
    const many: Array<{ id: string; label: string; properties: { source_file: string } }> = [];
    const contains: Array<{ source: string; target: string; type: string }> = [];
    for (let file = 0; file < 400; file += 1) {
      const path = `pkg${file % 5}/mod${file % 17}/file${file}.ts`;
      many.push({ id: `f${file}`, label: `file${file}.ts`, properties: { source_file: path } });
      for (let member = 0; member < 3; member += 1) {
        many.push({ id: `f${file}.m${member}`, label: `m${member}`, properties: { source_file: path } });
        contains.push({ source: `f${file}`, target: `f${file}.m${member}`, type: "contains" });
      }
    }
    const meta = { nodeRadius: 9, minEdge: 30 };
    const { hierarchy, layout } = buildTreeFrameLayout({ nodes: many, links: contains, meta, config });
    expect(span(layout.targets)).toBeGreaterThan(TREE_READABLE_SPAN);

    let shortest = Infinity;
    for (const [child, parent] of hierarchy.parentOf) {
      const from = layout.targets.get(parent) ?? layout.anchorPositions.get(parent)!;
      const to = layout.targets.get(child) ?? layout.anchorPositions.get(child)!;
      shortest = Math.min(shortest, Math.hypot(from.x - to.x, from.y - to.y, from.z - to.z));
    }
    expect(shortest).toBeCloseTo(meta.minEdge, 6);
  });

  it("gives a collapsed node the room of the links it stands for, as it is drawn", () => {
    // Two leaves under one file; one is a collapsed node standing for 40 links.
    const build = (folded: boolean) =>
      buildTreeFrameLayout({
        nodes: [
          { id: "file", label: "a.ts", properties: { source_file: "src/a.ts" } },
          { id: "one", label: "one", properties: { source_file: "src/a.ts" } },
          {
            id: "two",
            label: "two",
            properties: { source_file: "src/a.ts" },
            ...(folded ? { isCollapsed: true, frozenVisualEdgeCount: 40 } : {}),
          },
        ],
        links: [
          { source: "file", target: "one", type: "contains" },
          { source: "file", target: "two", type: "contains" },
        ],
        meta: { nodeRadius: 1, minEdge: 1 },
        config: { pathField: "source_file" },
      }).layout;
    const apart = (layout: ReturnType<typeof build>) => {
      const a = layout.targets.get("one")!;
      const b = layout.targets.get("two")!;
      return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    };
    const room = (drawnLinks: number) => (nodeDotRadius(1) + nodeDotRadius(drawnLinks) + TREE_LAYOUT_GAP) * TREE_MAX_ROOM;

    expect(apart(build(false))).toBeGreaterThanOrEqual(room(1) * 0.999);
    expect(apart(build(true))).toBeGreaterThanOrEqual(room(40) * 0.999);
    expect(apart(build(true))).toBeGreaterThan(apart(build(false)));
  });

  it("gives the hub of a folded Group the room of the members it holds", () => {
    const build = (held: number) =>
      buildTreeFrameLayout({
        nodes: [
          { id: "file", label: "a.ts", properties: { source_file: "src/a.ts" } },
          { id: "one", label: "one", properties: { source_file: "src/a.ts" } },
          {
            id: "two",
            label: "two",
            properties: { source_file: "src/a.ts" },
            ...(held > 0 ? { foldMemberCount: held } : {}),
          },
        ],
        links: [
          { source: "file", target: "one", type: "contains" },
          { source: "file", target: "two", type: "contains" },
        ],
        meta: { nodeRadius: 1, minEdge: 1 },
        config: { pathField: "source_file" },
      }).layout;
    const apart = (layout: ReturnType<typeof build>) => {
      const a = layout.targets.get("one")!;
      const b = layout.targets.get("two")!;
      return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    };
    // The hub has one link in the Scene and holds 40 members: its dot draws `foldHubScale(40)` larger.
    const room = (hubScale: number) => (nodeDotRadius(1) + nodeDotRadius(1) * hubScale + TREE_LAYOUT_GAP) * TREE_MAX_ROOM;
    expect(apart(build(40))).toBeGreaterThanOrEqual(room(foldHubScale(40)) * 0.999);
    expect(apart(build(40))).toBeGreaterThan(apart(build(0)));
  });

  it("gives each node the room of its own dot: a node with more links keeps its neighbours farther off (#207)", () => {
    // Two files of four members each, side by side. One file's members are leaves, the other's
    // each carry eight more links, so they draw as larger dots.
    const star = (file: string, busy: boolean) => {
      const members = [0, 1, 2, 3].map((member) => ({
        id: `${file}.m${member}`,
        label: `m${member}`,
        properties: { source_file: `src/${file}.ts` },
      }));
      return {
        nodes: [{ id: file, label: `${file}.ts`, properties: { source_file: `src/${file}.ts` } }, ...members],
        links: members.flatMap((member) => [
          { source: file, target: member.id, type: "contains" },
          ...(busy ? [0, 1, 2, 3, 4, 5, 6, 7].map(() => ({ source: member.id, target: "hub", type: "calls" })) : []),
        ]),
      };
    };
    const quiet = star("quiet", false);
    const busy = star("busy", true);
    const hub = { id: "hub", label: "hub", properties: { source_file: "lib/hub.ts" } };
    const meta = { nodeRadius: 1, minEdge: 1 };
    const { layout } = buildTreeFrameLayout({
      nodes: [...quiet.nodes, ...busy.nodes, hub],
      links: [...quiet.links, ...busy.links],
      meta,
      config: { pathField: "source_file" },
    });
    const nearest = (file: string) => {
      const members = [0, 1, 2, 3].map((member) => layout.targets.get(`${file}.m${member}`)!);
      let best = Infinity;
      for (const a of members) {
        for (const b of members) {
          if (a !== b) best = Math.min(best, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z));
        }
      }
      return best;
    };
    // Each pair keeps its two dots plus the gap, times the room a tree this small gets.
    const room = (linkCount: number) => (2 * nodeDotRadius(linkCount) + TREE_LAYOUT_GAP) * TREE_MAX_ROOM;
    expect(nearest("quiet")).toBeGreaterThanOrEqual(room(1) * 0.999);
    expect(nearest("busy")).toBeGreaterThanOrEqual(room(9) * 0.999);
    expect(nearest("busy")).toBeGreaterThan(nearest("quiet") * 1.2);
  });

  it("never gives a node less room than the collide radius, which physics would push it out to", () => {
    const meta = { nodeRadius: 30, minEdge: 10 };
    expect(treeNodeRoom(1, meta) + TREE_LAYOUT_GAP / 2).toBe(30);
    expect(treeNodeRoom(1, DEFAULT_TREE_LAYOUT_META)).toBe(nodeDotRadius(1));
    expect(treeNodeRoom(40, DEFAULT_TREE_LAYOUT_META)).toBe(nodeDotRadius(40));
  });
});

describe("treeRoomFor", () => {
  it("opens a small tree up, at most twice, and leaves a large one as tight as its dots allow", () => {
    expect(treeRoomFor(0)).toBe(TREE_MAX_ROOM);
    expect(treeRoomFor(TREE_READABLE_SPAN / 4)).toBe(TREE_MAX_ROOM);
    expect(treeRoomFor(TREE_READABLE_SPAN / 1.5)).toBeCloseTo(1.5, 6);
    expect(treeRoomFor(TREE_READABLE_SPAN)).toBe(1);
    expect(treeRoomFor(TREE_READABLE_SPAN * 5)).toBe(1);
  });
});

describe("the tree of the shipped Graphify sample, by folder (#207)", () => {
  const { hierarchy, layout } = buildTreeFrameLayout({
    nodes: SAMPLE.nodes,
    links: SAMPLE.links,
    meta: DEFAULT_TREE_LAYOUT_META,
    config: { pathField: "source_file" },
  });

  it("fits the readable span: framed whole on a laptop window, its larger dots show at 8 px or more", () => {
    // It was 1,249 by 1,616 by 1,233, and a 12.6-unit dot showed at 3.9 px in a 572 px band.
    expect(span(layout.targets)).toBeLessThanOrEqual(TREE_READABLE_SPAN * 1.001);
    const pxPerUnit = (572 * 0.88) / span(layout.targets);
    expect(12.6 * pxPerUnit).toBeGreaterThanOrEqual(8);
  });

  it("is about as wide as it is tall, so it uses more than half of a landscape view's width", () => {
    const side = (axis: "x" | "y") => {
      const values = [...layout.targets.values()].map((target) => target[axis]);
      return Math.max(...values) - Math.min(...values);
    };
    // It was 0.77: the loose top-level files sat a full level below the folders.
    expect(side("x") / side("y")).toBeGreaterThan(0.92);
  });

  it("sets the loose top-level files beside the folders, not a level away", () => {
    const topLevel = SAMPLE.nodes.filter((node) => !String(node.properties?.source_file ?? "").includes("/"));
    const inFolders = SAMPLE.nodes.filter((node) => String(node.properties?.source_file ?? "").includes("/"));
    expect(topLevel.length).toBeGreaterThan(50);
    let nearest = Infinity;
    for (const a of topLevel) {
      for (const b of inFolders) {
        const at = layout.targets.get(a.id)!;
        const bt = layout.targets.get(b.id)!;
        nearest = Math.min(nearest, Math.hypot(at.x - bt.x, at.y - bt.y, at.z - bt.z));
      }
    }
    // It was 699 of a tree 1,616 tall (0.43 of its span); it is 0.34 now. The limit sits halfway.
    expect(nearest / span(layout.targets)).toBeLessThan(0.385);
    expect(hierarchy.childrenOf.get(hierarchy.rootId)!.length).toBe(13);
  });
});

describe("getTreeLayoutMetaFromSpecs", () => {
  it("takes the node radius from the collide force and the edge length from the link force", () => {
    expect(
      getTreeLayoutMetaFromSpecs([
        { type: "d3/collide", params: { radiusBase: 18, strength: 1, iterations: 2 } },
        { type: "d3/link", params: { strength: 0.15, distance: 70 } },
      ]),
    ).toEqual({ nodeRadius: 18, minEdge: 70 });
  });

  it("falls back to the defaults when the forces are missing or odd", () => {
    expect(getTreeLayoutMetaFromSpecs([])).toEqual(DEFAULT_TREE_LAYOUT_META);
    expect(
      getTreeLayoutMetaFromSpecs([{ type: "d3/link", params: { distance: Number.NaN } }]),
    ).toEqual(DEFAULT_TREE_LAYOUT_META);
  });
});

describe("createTreeFrameLayoutCache", () => {
  it("rebuilds only when the topology key or the layout meta changes", () => {
    const cache = createTreeFrameLayoutCache();
    let builds = 0;
    const build = () => {
      builds += 1;
      return buildTreeFrameLayout({ nodes, links, meta: DEFAULT_TREE_LAYOUT_META, config });
    };

    const scene = {};
    const first = cache.get(scene, "topology-1", DEFAULT_TREE_LAYOUT_META, build);
    expect(cache.get(scene, "topology-1", DEFAULT_TREE_LAYOUT_META, build)).toBe(first);
    expect(builds).toBe(1);

    expect(cache.get(scene, "topology-2", DEFAULT_TREE_LAYOUT_META, build)).not.toBe(first);
    expect(builds).toBe(2);

    cache.get(scene, "topology-2", { ...DEFAULT_TREE_LAYOUT_META, minEdge: 99 }, build);
    expect(builds).toBe(3);
  });

  it("rebuilds for another scene even when its topology key happens to match", () => {
    const cache = createTreeFrameLayoutCache();
    let builds = 0;
    const build = () => {
      builds += 1;
      return buildTreeFrameLayout({ nodes, links, meta: DEFAULT_TREE_LAYOUT_META, config });
    };

    cache.get({}, "topology-1", DEFAULT_TREE_LAYOUT_META, build);
    cache.get({}, "topology-1", DEFAULT_TREE_LAYOUT_META, build);
    expect(builds).toBe(2);
  });
});
