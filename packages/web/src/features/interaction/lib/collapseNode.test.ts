import { readFileSync } from "node:fs";

import { readVault } from "@semantra/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  COLLAPSE_TUG_DURATION_MS,
  collapseAllExpandedNodes,
  collapseNode,
  expandNode,
  findCollapsibleHubIds,
  findIsolatedNodeIds,
  ISOLATED_PRUNE_QUERY_ID,
  isNodeCollapsed,
  toggleNodeCollapse,
} from "./collapseNode";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import { useGraphStore } from "@/entities/brain/store";
import "@/entities/query/lib/connectors";
import { importedConnector } from "@/entities/query/lib/importedConnector";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { registerFileOpener } from "@/entities/query/lib/importedConnector/fileNodes";
import { importedSceneId, type ImportedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import { byId } from "@/entities/query/model/derivedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import {
  clearLocalizedTugsForTest,
  getActiveLocalizedTugs,
} from "@/features/scene/derivation/attractTugLowering";
import { evaluateTraversal } from "@/features/scene/derivation/evaluateTraversal";

// hub (degree 3) with two leaf neighbors (leaf1, leaf2, only touch hub) and one
// shared neighbor (shared, also linked to other) which must survive collapse.
const seedBrain = () => {
  const brain = createGraphologyBrain();
  for (const id of ["hub", "leaf1", "leaf2", "shared", "other"]) {
    brain.mutate.addNode(id, { id, label: id, type: "Node", active: true });
  }
  const edge = (id: string, s: string, t: string) =>
    brain.mutate.addEdge(id, s, t, { id, source: s, target: t, type: "link", active: true });
  edge("e1", "hub", "leaf1");
  edge("e2", "hub", "leaf2");
  edge("e3", "hub", "shared");
  edge("e4", "shared", "other");
  return brain;
};

const collapseHide = () =>
  useNamedQueryStore.getState().queries.find((q) => q.id === "collapse-hide:hub");
const collapseExpand = () =>
  useNamedQueryStore.getState().queries.find((q) => q.id === "collapse-expand:hub");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  clearLocalizedTugsForTest();
});

afterEach(() => {
  clearLocalizedTugsForTest();
  useNamedQueryStore.getState().clear();
  vi.useRealTimers();
});

describe("collapseNode", () => {
  it("collapses the node and hides only its leaf neighbors via a transient hide query", () => {
    const brain = seedBrain();
    collapseNode(brain, "hub");

    expect(isNodeCollapsed(brain, "hub")).toBe(true);

    const q = collapseHide();
    expect(q).toBeDefined();
    expect(q?.action).toBe("hide");
    expect(q?.transient).toBe(true);
    expect(q?.enabled).toBe(false);
    expect(q?.producer.kind).toBe("pipeline");
    expect(q?.target).toBe("both");
    expect(getActiveLocalizedTugs()).toEqual([
      expect.objectContaining({
        targetNodeId: "hub",
        nodeIds: expect.arrayContaining(["leaf1", "leaf2"]),
        direction: "in",
      }),
    ]);
    vi.advanceTimersByTime(COLLAPSE_TUG_DURATION_MS);
    expect(collapseHide()?.enabled).toBe(true);
    expect(brain.graph.getNodeAttribute("hub", "frozenVisualEdgeCount")).toBe(3);
    expect(brain.graph.getNodeAttribute("leaf1", "collapseParentId")).toBe("hub");
    expect(brain.graph.getNodeAttribute("leaf2", "collapseParentId")).toBe("hub");
    expect(brain.graph.getNodeAttribute("shared", "collapseParentId")).toBeUndefined();
    expect(brain.graph.getEdgeAttribute("e1", "collapseParentId")).toBe("hub");
    expect(brain.graph.getEdgeAttribute("e2", "collapseParentId")).toBe("hub");
    expect(brain.graph.getEdgeAttribute("e3", "collapseParentId")).toBeUndefined();
    expect(brain.graph.getEdgeAttribute("e3", "active")).toBe(true);

    const payload = brain.graph.getNodeAttribute("hub", "collapsePayload") as
      | { nodeIds: string[]; edgeKeys: string[] }
      | undefined;
    expect(payload?.nodeIds).toEqual(expect.arrayContaining(["leaf1", "leaf2"]));
    expect(payload?.nodeIds).not.toContain("shared");
    expect(payload?.edgeKeys).toEqual(expect.arrayContaining(["e1", "e2"]));
  });

  it("expand mints the opposite query and clears the nested payload", () => {
    const brain = seedBrain();
    collapseNode(brain, "hub");
    vi.advanceTimersByTime(COLLAPSE_TUG_DURATION_MS + 1);
    expandNode(brain, "hub");

    expect(isNodeCollapsed(brain, "hub")).toBe(false);
    expect(brain.graph.getNodeAttribute("hub", "collapsePayload")).toBeUndefined();
    expect(brain.graph.getNodeAttribute("hub", "frozenVisualEdgeCount")).toBeUndefined();
    expect(brain.graph.getNodeAttribute("leaf1", "collapseParentId")).toBeUndefined();
    expect(brain.graph.getEdgeAttribute("e1", "collapseParentId")).toBeUndefined();
    expect(collapseExpand()).toMatchObject({
      action: "expand",
      target: "both",
      enabled: true,
      transient: true,
    });
    expect(getActiveLocalizedTugs()).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: "semantic-expansion:hub:leaf1",
        targetNodeId: "hub",
        nodeIds: ["leaf1"],
        direction: "out",
        targetDirection: expect.any(Object),
      }),
      expect.objectContaining({
        id: "semantic-expansion:hub:leaf2",
        targetNodeId: "hub",
        nodeIds: ["leaf2"],
        direction: "out",
        targetDirection: expect.any(Object),
      }),
    ]));

    collapseNode(brain, "hub");
    expect(collapseHide()?.enabled).toBe(false);
    vi.advanceTimersByTime(COLLAPSE_TUG_DURATION_MS);
    expect(collapseHide()?.enabled).toBe(true);
    expect(collapseExpand()?.enabled).toBe(false);
  });

  it("does not mint expand before a Wikidata expansion query is done and materialized", () => {
    const brain = seedBrain();
    brain.updateNodeAttributes("hub", { properties: { wikidataId: "Q42" } });
    collapseNode(brain, "hub");
    vi.advanceTimersByTime(COLLAPSE_TUG_DURATION_MS + 1);

    expandNode(brain, "hub");
    expect(isNodeCollapsed(brain, "hub")).toBe(true);
    expect(collapseExpand()).toBeUndefined();

    useNamedQueryStore.getState().upsert({
      id: "wikidata:expand:Q42",
      handle: "wikidataexpandq42",
      label: "Expand Wikidata: Q42",
      origin: "user",
      producer: {
        kind: "remote",
        plan: {
          kind: "remote",
          connectorId: "wikidata",
          sourceId: "src-1",
          sourceName: "Wikidata",
          operation: {
            kind: "lookup",
            entity: { id: "Q42", label: "Q42" },
            depth: 1,
            direction: "both",
            limit: 80,
          },
        },
      },
    });
    useNamedQueryStore.getState().setStatus("wikidataexpandq42", {
      state: "done",
      materializations: [
        {
          sourceId: "src-1",
          payload: {
            nodes: [{ id: "leaf1", label: "Leaf 1", type: "Node" }],
            links: [],
          },
        },
      ],
    });

    expandNode(brain, "hub");
    expect(isNodeCollapsed(brain, "hub")).toBe(false);
    expect(collapseExpand()).toBeDefined();
  });

  it("toggleNodeCollapse flips state", () => {
    const brain = seedBrain();
    toggleNodeCollapse(brain, "hub");
    vi.advanceTimersByTime(COLLAPSE_TUG_DURATION_MS + 1);
    expect(isNodeCollapsed(brain, "hub")).toBe(true);
    toggleNodeCollapse(brain, "hub");
    expect(isNodeCollapsed(brain, "hub")).toBe(false);
  });

  it("expand never leaves x/y/z stamped on brain nodes (PX2)", () => {
    const brain = seedBrain();
    collapseNode(brain, "hub");
    vi.advanceTimersByTime(COLLAPSE_TUG_DURATION_MS + 60);
    expandNode(brain, "hub");
    for (const id of ["leaf1", "leaf2"]) {
      const attrs = brain.graph.getNodeAttributes(id) as { x?: number; y?: number; z?: number };
      expect(attrs.x).toBeUndefined();
      expect(attrs.y).toBeUndefined();
      expect(attrs.z).toBeUndefined();
    }
  });
});

// A two-hub backbone (hubA — hubB — c — hubA triangle) where each hub carries
// its own degree-1 leaves. Collapsing the whole graph must prune every leaf and
// leave the connected triangle intact.
const seedMultiHubBrain = () => {
  const brain = createGraphologyBrain();
  for (const id of ["hubA", "hubB", "c", "a1", "a2", "b1"]) {
    brain.mutate.addNode(id, { id, label: id, type: "Node", active: true });
  }
  const edge = (id: string, s: string, t: string) =>
    brain.mutate.addEdge(id, s, t, { id, source: s, target: t, type: "link", active: true });
  edge("t1", "hubA", "hubB"); // backbone triangle
  edge("t2", "hubB", "c");
  edge("t3", "c", "hubA");
  edge("la1", "hubA", "a1"); // hubA leaves
  edge("la2", "hubA", "a2");
  edge("lb1", "hubB", "b1"); // hubB leaf
  return brain;
};

const collapseHideFor = (nodeId: string) =>
  useNamedQueryStore.getState().queries.find((q) => q.id === `collapse-hide:${nodeId}`);

describe("findCollapsibleHubIds", () => {
  it("returns every degree>=2 node that carries a degree-1 leaf, sorted", () => {
    const brain = seedMultiHubBrain();
    expect(findCollapsibleHubIds(brain)).toEqual(["hubA", "hubB"]);
  });

  it("ignores backbone-only nodes and does not treat a leaf as a hub", () => {
    const brain = seedMultiHubBrain();
    const hubs = findCollapsibleHubIds(brain);
    expect(hubs).not.toContain("c"); // degree 2 but no degree-1 neighbour
    expect(hubs).not.toContain("a1"); // a leaf itself is never a hub
  });

  it("returns [] for a graph with no dangling leaves", () => {
    const brain = createGraphologyBrain();
    for (const id of ["x", "y", "z"]) {
      brain.mutate.addNode(id, { id, label: id, type: "Node", active: true });
    }
    brain.mutate.addEdge("xy", "x", "y", { id: "xy", source: "x", target: "y", type: "link", active: true });
    brain.mutate.addEdge("yz", "y", "z", { id: "yz", source: "y", target: "z", type: "link", active: true });
    brain.mutate.addEdge("zx", "z", "x", { id: "zx", source: "z", target: "x", type: "link", active: true });
    expect(findCollapsibleHubIds(brain)).toEqual([]);
  });

  it("does not report a hub that is already collapsed", () => {
    const brain = seedMultiHubBrain();
    collapseNode(brain, "hubA");
    expect(findCollapsibleHubIds(brain)).toEqual(["hubB"]);
  });

  it("skips a client-fetch hub whose neighbors were never remote-expanded (would be un-re-expandable)", () => {
    const brain = seedMultiHubBrain();
    // hubA is a Wikidata node but has NO wikidata:expand query, so expandNode's
    // guard would refuse to restore it, collapsing it would be a one-way trip.
    brain.updateNodeAttributes("hubA", { properties: { wikidataId: "Q1" } });
    const hubs = findCollapsibleHubIds(brain);
    expect(hubs).not.toContain("hubA");
    expect(hubs).toContain("hubB");
  });
});

describe("findIsolatedNodeIds", () => {
  it("returns only nodes with zero edges, sorted", () => {
    const brain = seedMultiHubBrain();
    brain.mutate.addNode("floatB", { id: "floatB", label: "floatB", type: "Node", active: true });
    brain.mutate.addNode("floatA", { id: "floatA", label: "floatA", type: "Node", active: true });
    expect(findIsolatedNodeIds(brain)).toEqual(["floatA", "floatB"]);
  });

  it("returns [] when every node has an edge", () => {
    const brain = seedMultiHubBrain();
    expect(findIsolatedNodeIds(brain)).toEqual([]);
  });
});

describe("collapseAllExpandedNodes", () => {
  it("collapses every hub in one pass and prunes all leaves, keeping the backbone", () => {
    const brain = seedMultiHubBrain();

    const result = collapseAllExpandedNodes(brain);

    expect(result.collapsedHubs).toEqual(["hubA", "hubB"]);
    expect(isNodeCollapsed(brain, "hubA")).toBe(true);
    expect(isNodeCollapsed(brain, "hubB")).toBe(true);

    // Leaves are query-witnessed as collapsed under their own hub.
    expect(brain.graph.getNodeAttribute("a1", "collapseParentId")).toBe("hubA");
    expect(brain.graph.getNodeAttribute("a2", "collapseParentId")).toBe("hubA");
    expect(brain.graph.getNodeAttribute("b1", "collapseParentId")).toBe("hubB");

    // Backbone triangle survives untouched.
    expect(isNodeCollapsed(brain, "c")).toBe(false);
    expect(brain.graph.getNodeAttribute("c", "collapseParentId")).toBeUndefined();

    // One transient hide query per collapsed hub.
    expect(collapseHideFor("hubA")).toBeDefined();
    expect(collapseHideFor("hubB")).toBeDefined();
    vi.advanceTimersByTime(COLLAPSE_TUG_DURATION_MS);
    expect(collapseHideFor("hubA")?.enabled).toBe(true);
    expect(collapseHideFor("hubB")?.enabled).toBe(true);
  });

  it("is a no-op when nothing is expanded and skips already-collapsed hubs", () => {
    const brain = seedMultiHubBrain();

    expect(collapseAllExpandedNodes(brain).collapsedHubs).toEqual(["hubA", "hubB"]);
    // Second pass: everything already collapsed and nothing isolated, so no-op.
    const second = collapseAllExpandedNodes(brain);
    expect(second.collapsedHubs).toEqual([]);
    expect(second.prunedIsolatedNodes).toEqual([]);
  });

  it("prunes disconnected nodes via one transient hide query while keeping connected nodes", () => {
    const brain = seedMultiHubBrain();
    brain.mutate.addNode("orphan1", { id: "orphan1", label: "orphan1", type: "Node", active: true });
    brain.mutate.addNode("orphan2", { id: "orphan2", label: "orphan2", type: "Node", active: true });

    const result = collapseAllExpandedNodes(brain);

    expect(result.prunedIsolatedNodes).toEqual(["orphan1", "orphan2"]);

    // A single transient system hide query witnesses the pruned orphans.
    const pruneQuery = useNamedQueryStore
      .getState()
      .queries.find((q) => q.id === ISOLATED_PRUNE_QUERY_ID);
    expect(pruneQuery).toMatchObject({
      action: "hide",
      origin: "system",
      transient: true,
      enabled: true,
    });

    // Connected backbone nodes are never pruned.
    expect(result.prunedIsolatedNodes).not.toContain("c");
    expect(result.prunedIsolatedNodes).not.toContain("hubA");
  });

  it("lets a wikidata hub be re-expanded after collapse-all", () => {
    const brain = seedMultiHubBrain();
    // Make hubA a materialized wikidata node whose neighbors are already loaded.
    brain.updateNodeAttributes("hubA", { properties: { wikidataId: "Q1" } });
    const store = useNamedQueryStore.getState();
    store.upsert({
      id: "wikidata:expand:Q1",
      handle: "wikidataexpandq1",
      label: "Expand Wikidata: Q1",
      origin: "user",
      producer: {
        kind: "remote",
        plan: {
          kind: "remote",
          connectorId: "wikidata",
          sourceId: "src-1",
          sourceName: "Wikidata",
          operation: {
            kind: "lookup",
            entity: { id: "Q1", label: "Q1" },
            depth: 1,
            direction: "both",
            limit: 80,
          },
        },
      },
    });
    store.setStatus("wikidataexpandq1", {
      state: "done",
      materializations: [
        { sourceId: "src-1", payload: { nodes: [{ id: "a1", label: "a1", type: "Node" }, { id: "a2", label: "a2", type: "Node" }], links: [] } },
      ],
    });

    collapseAllExpandedNodes(brain);
    expect(isNodeCollapsed(brain, "hubA")).toBe(true);
    vi.advanceTimersByTime(COLLAPSE_TUG_DURATION_MS + 1);

    // While collapsed, the leaves + their edges are hidden by derivation.
    const collapsed = evaluateTraversal(brain, useNamedQueryStore.getState().queries);
    expect(collapsed.hiddenNodeIds.has("a1")).toBe(true);
    expect(collapsed.hiddenEdgeKeys.has("la1")).toBe(true);

    // Right-click → "Expand": a loaded, collapsed node toggles back open and the
    // leaves + edges must become visible again in the derived frame.
    toggleNodeCollapse(brain, "hubA");
    expect(isNodeCollapsed(brain, "hubA")).toBe(false);
    expect(brain.graph.getNodeAttribute("a1", "collapseParentId")).toBeUndefined();

    const reExpanded = evaluateTraversal(brain, useNamedQueryStore.getState().queries);
    expect(reExpanded.hiddenNodeIds.has("a1")).toBe(false);
    expect(reExpanded.hiddenEdgeKeys.has("la1")).toBe(false);
  });

  it("returns a deterministic result independent of insertion order", () => {
    const build = (ids: readonly string[]) => {
      const brain = createGraphologyBrain();
      for (const id of ids) {
        brain.mutate.addNode(id, { id, label: id, type: "Node", active: true });
      }
      const edge = (s: string, t: string) =>
        brain.mutate.addEdge(`${s}-${t}`, s, t, {
          id: `${s}-${t}`,
          source: s,
          target: t,
          type: "link",
          active: true,
        });
      edge("hubA", "hubB");
      edge("hubA", "a1");
      edge("hubB", "b1");
      return brain;
    };

    const forward = collapseAllExpandedNodes(build(["hubA", "hubB", "a1", "b1"]));
    useNamedQueryStore.getState().clear();
    const reversed = collapseAllExpandedNodes(build(["b1", "a1", "hubB", "hubA"]));
    expect(forward).toEqual(reversed);
    expect(forward.collapsedHubs).toEqual(["hubA", "hubB"]);
  });
});

// A dropped folder holding a Graphify graph, its graph opened under its file node (066) and in the Scene.
const SAMPLE_TEXT = readFileSync(
  new URL("../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url),
  "utf8",
);
const GRAPH_PATH = "graphify-out/graph.json";

const openedFileScene = async () => {
  useImportedDatasetStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  const brain = createGraphologyBrain();
  useGraphStore.setState({ brain });
  const folder = importedConnector.fileImport.importFile(
    {
      name: "project.vault.json",
      text: JSON.stringify(readVault("project", [], [{ path: GRAPH_PATH, size: SAMPLE_TEXT.length, modified: 1 }])),
    },
    { readWith: "obsidian" },
  );
  const fileNodeId = importedSceneId(folder.sourceId as ImportedDatasetId, GRAPH_PATH);
  const fileNode = useImportedDatasetStore.getState().datasets.get(folder.sourceId)!.index.nodes.get(fileNodeId)!;
  useSceneDataSourceStore.getState().attachSource(folder.sourceId, folder.sourceName, importedConnector.id);
  await useGraphStore.getState().ingest({ nodes: [fileNode], links: [] }, { sourceId: folder.sourceId });

  const opened = importedConnector.fileImport.importFile(
    { name: "graph.json", text: SAMPLE_TEXT },
    { openedFrom: { datasetId: folder.sourceId as ImportedDatasetId, path: GRAPH_PATH } },
  );
  useSceneDataSourceStore.getState().attachSource(opened.sourceId, opened.sourceName, importedConnector.id);
  const { payload } = await importedConnector.executeRemoteQuery({
    kind: "remote",
    connectorId: importedConnector.id,
    sourceId: opened.sourceId,
    sourceName: opened.sourceName,
    operation: { kind: "load" },
  });
  await useGraphStore.getState().ingest(payload, { sourceId: opened.sourceId });
  const dataset = useImportedDatasetStore.getState().datasets.get(opened.sourceId)!;
  const bridges = payload.links.filter((link) => String(link.source) === fileNodeId).map((link) => String(link.id));
  const fold = importedConnector.nodeExpand.foldOf(brain.graph.getNodeAttributes(fileNodeId) as BrainNodeAttributes)!;
  return { brain, fileNodeId, opened, dataset, bridges, fold };
};

const hiddenNow = (brain: ReturnType<typeof createGraphologyBrain>) =>
  evaluateTraversal(brain, useNamedQueryStore.getState().queries);

describe("Collapse on an opened file node (067)", () => {
  afterEach(() => {
    useImportedDatasetStore.getState().clear();
    useSceneDataSourceStore.getState().clearAll();
  });

  it("hides every node of the opened Dataset and its bridges, writes no collapseParentId, and keeps them loaded", async () => {
    const { brain, fileNodeId, opened, dataset, bridges, fold } = await openedFileScene();
    expect(bridges.length).toBeGreaterThan(0);
    const order = brain.graph.order;
    // Not only leaves: a node of the opened graph linked to more than one other.
    const inner = fold.nodeIds.find((id) => brain.graph.edges(id).length > 1)!;
    expect(inner).toBeDefined();

    collapseNode(brain, fileNodeId, fold);

    expect(isNodeCollapsed(brain, fileNodeId)).toBe(true);
    // Above 300 nodes there is no tug: the hide is on at once.
    expect(getActiveLocalizedTugs()).toEqual([]);
    expect(useNamedQueryStore.getState().queries.find((q) => q.id === `collapse-fold:${fileNodeId}`)?.enabled).toBe(true);

    const { hiddenNodeIds, hiddenEdgeKeys } = hiddenNow(brain);
    for (const id of fold.nodeIds) expect(hiddenNodeIds.has(id)).toBe(true);
    // A bridge hides with the opened root it ends at: a link with a hidden end is not drawn.
    for (const key of bridges) expect(hiddenNodeIds.has(brain.graph.extremities(key)[1])).toBe(true);
    expect(hiddenEdgeKeys.size).toBe(0);
    expect(hiddenNodeIds.has(inner)).toBe(true);
    expect(hiddenNodeIds.has(fileNodeId)).toBe(false);

    let stamped = 0;
    brain.graph.forEachNode((_id, attrs) => {
      if (attrs.collapseParentId !== undefined) stamped += 1;
    });
    brain.graph.forEachEdge((_key, attrs) => {
      if (attrs.collapseParentId !== undefined) stamped += 1;
    });
    expect(stamped).toBe(0);

    // Folded, not gone: the nodes stay in the brain and the Dataset in the Scene, and search finds them.
    expect(brain.graph.order).toBe(order);
    expect(useSceneDataSourceStore.getState().attachedSources.has(opened.sourceId)).toBe(true);
    const someone = dataset.index.nodes.get(inner)!;
    const hits = await importedConnector.resolveEntities({ query: String(someone.label) });
    expect(hits.some((hit) => hit.id === inner)).toBe(true);
  });

  it("Expand shows them again without reading the file", async () => {
    const { brain, fileNodeId, bridges, fold } = await openedFileScene();
    const open = vi.fn(async () => undefined);
    const undo = registerFileOpener(open);
    collapseNode(brain, fileNodeId, fold);

    expandNode(brain, fileNodeId, fold);

    expect(isNodeCollapsed(brain, fileNodeId)).toBe(false);
    expect(brain.graph.getNodeAttribute(fileNodeId, "collapsePayload")).toBeUndefined();
    const { hiddenNodeIds, hiddenEdgeKeys } = hiddenNow(brain);
    for (const id of fold.nodeIds) expect(hiddenNodeIds.has(id)).toBe(false);
    for (const key of bridges) {
      expect(hiddenEdgeKeys.has(key)).toBe(false);
      expect(hiddenNodeIds.has(brain.graph.extremities(key)[1])).toBe(false);
    }
    expect(open).not.toHaveBeenCalled();
    undo();
  });

  it("lifts the fold when the opened file has left the Scene, so Expand brings it back shown", async () => {
    const { brain, fileNodeId, opened, fold } = await openedFileScene();
    collapseNode(brain, fileNodeId, fold);
    useSceneDataSourceStore.getState().detachSource(opened.sourceId);
    expect(brain.graph.hasNode(fileNodeId)).toBe(true);

    // No fold to pass any more (the Dataset is not in the Scene); the collapse knows it was one.
    expandNode(brain, fileNodeId);

    expect(isNodeCollapsed(brain, fileNodeId)).toBe(false);
    expect(useNamedQueryStore.getState().queries.find((q) => q.id === `collapse-fold:${fileNodeId}`)?.enabled).toBe(false);
  });
});

/** A fold's hide, its own Query beside the leaf collapse's. */
const foldHide = () => useNamedQueryStore.getState().queries.find((q) => q.id === "collapse-fold:hub");

describe("collapseNode with a fold", () => {
  it("tugs a fold of 300 nodes or fewer in before it hides, every node of it, leaves or not", () => {
    const brain = seedBrain();
    const fold = { nodeIds: ["leaf1", "shared", "other"], members: byId(["leaf1", "shared", "other"]) };

    collapseNode(brain, "hub", fold);

    expect(getActiveLocalizedTugs()).toEqual([
      expect.objectContaining({ targetNodeId: "hub", nodeIds: ["leaf1", "shared", "other"], direction: "in" }),
    ]);
    expect(foldHide()?.enabled).toBe(false);
    vi.advanceTimersByTime(COLLAPSE_TUG_DURATION_MS);
    // Still the tug's last ms: it shows what it pulls, so the hide waits one more.
    expect(foldHide()?.enabled).toBe(false);
    vi.advanceTimersByTime(1);
    expect(foldHide()?.enabled).toBe(true);
    const { hiddenNodeIds } = evaluateTraversal(brain, useNamedQueryStore.getState().queries);
    expect([...hiddenNodeIds].sort()).toEqual(["leaf1", "other", "shared"]);
    expect(brain.graph.getNodeAttribute("leaf1", "collapseParentId")).toBeUndefined();

    expandNode(brain, "hub", fold);
    expect(foldHide()?.enabled).toBe(false);
    expect(evaluateTraversal(brain, useNamedQueryStore.getState().queries).hiddenNodeIds.size).toBe(0);
    expect(getActiveLocalizedTugs()).toEqual(expect.arrayContaining([
      expect.objectContaining({ targetNodeId: "hub", nodeIds: ["leaf1", "shared", "other"], direction: "out" }),
    ]));
  });

  it("skips the tug above 300 nodes", () => {
    const brain = seedBrain();
    const many = Array.from({ length: 301 }, (_, index) => `n${index}`);
    collapseNode(brain, "hub", { nodeIds: many, members: byId(many) });
    expect(getActiveLocalizedTugs()).toEqual([]);
    expect(foldHide()?.enabled).toBe(true);
    expandNode(brain, "hub", { nodeIds: many, members: byId(many) });
    expect(getActiveLocalizedTugs()).toEqual([]);
  });
});
