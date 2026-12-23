import { afterEach, describe, expect, it } from "vitest";

import {
  analyzeGraphCleanup,
  collapseBranch,
  cleanUpGraph,
  cleanupQueryIdForAnchor,
  expandCleanupAt,
  expandGraphCleanup,
  GRAPH_CLEANUP_QUERY_ID,
  GRAPH_CLEANUP_ISOLATES_QUERY_ID,
  graphCleanupNodeCount,
  isGraphCleanupActive,
  selectCollapsedCleanupAnchors,
} from "./cleanupGraph";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { byId } from "@/entities/query/model/derivedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { pinNodes } from "@/features/interaction/lib/pinNodes";
import { evaluateTraversal } from "@/features/scene/derivation/evaluateTraversal";

const brainWith = (nodeIds: readonly string[], edges: ReadonlyArray<readonly [string, string, string]>) => {
  const brain = createGraphologyBrain();
  for (const id of nodeIds) brain.mutate.addNode(id, { id, label: id, type: "Node", active: true });
  for (const [id, source, target] of edges) {
    brain.mutate.addEdge(id, source, target, { id, source, target, type: "link", active: true });
  }
  return brain;
};

afterEach(() => useNamedQueryStore.getState().clear());

describe("analyzeGraphCleanup", () => {
  it("collapses a reciprocal branch attached to the highest-degree visible hub", () => {
    const brain = brainWith(
      ["hub", "core-a", "core-b", "a", "b"],
      [["h-a", "hub", "a"], ["a-b", "a", "b"], ["b-a", "b", "a"], ["h-ca", "hub", "core-a"], ["h-cb", "hub", "core-b"], ["ca-cb", "core-a", "core-b"]]
    );

    expect(analyzeGraphCleanup(brain)).toMatchObject({
      branches: [{ anchorId: "hub", nodeIds: ["a", "b"], edgeKeys: ["a-b", "b-a", "h-a"] }],
      nodeIds: ["a", "b"],
    });
  });

  it("deduplicates parallel edges when deciding whether a branch has one relationship to its hub", () => {
    const brain = brainWith(
      ["hub", "core-a", "core-b", "leaf"],
      [["h-leaf-a", "hub", "leaf"], ["h-leaf-b", "leaf", "hub"], ["h-ca", "hub", "core-a"], ["h-cb", "hub", "core-b"], ["ca-cb", "core-a", "core-b"]]
    );

    expect(analyzeGraphCleanup(brain).branches).toEqual([
      { anchorId: "hub", nodeIds: ["leaf"], edgeKeys: ["h-leaf-a", "h-leaf-b"] },
    ]);
  });

  it("keeps multiply connected regions visible", () => {
    const brain = brainWith(
      ["hub", "a", "b"],
      [["h-a", "hub", "a"], ["a-b", "a", "b"], ["b-h", "b", "hub"]]
    );

    expect(analyzeGraphCleanup(brain).nodeIds).toEqual([]);
  });

  it("keeps pinned branches while still collapsing their unpinned descendants", () => {
    const brain = brainWith(
      ["hub", "core-a", "core-b", "pinned", "leaf"],
      [["h-p", "hub", "pinned"], ["p-leaf", "pinned", "leaf"], ["h-ca", "hub", "core-a"], ["h-cb", "hub", "core-b"], ["ca-cb", "core-a", "core-b"]]
    );
    pinNodes(["pinned"]);

    expect(analyzeGraphCleanup(brain).branches).toEqual([
      { anchorId: "pinned", nodeIds: ["leaf"], edgeKeys: ["p-leaf"] },
    ]);
  });

  it("retains every high-degree hub and collapses only the hubs' leaf branches", () => {
    const brain = brainWith(
      ["jesus", "human", "j1", "j2", "h1", "h2"],
      [["jesus-human", "jesus", "human"], ["jesus-j1", "jesus", "j1"], ["jesus-j2", "jesus", "j2"], ["human-h1", "human", "h1"], ["human-h2", "human", "h2"]]
    );

    const analysis = analyzeGraphCleanup(brain);
    expect(analysis.branches).toEqual([
      { anchorId: "human", nodeIds: ["h1"], edgeKeys: ["human-h1"] },
      { anchorId: "human", nodeIds: ["h2"], edgeKeys: ["human-h2"] },
      { anchorId: "jesus", nodeIds: ["j1"], edgeKeys: ["jesus-j1"] },
      { anchorId: "jesus", nodeIds: ["j2"], edgeKeys: ["jesus-j2"] },
    ]);
    expect(analysis.nodeIds).not.toContain("human");
    expect(analysis.nodeIds).not.toContain("jesus");
  });

  it("includes unpinned isolated nodes but preserves pinned isolates", () => {
    const brain = brainWith(["floating", "pinned"], []);
    pinNodes(["pinned"]);

    expect(analyzeGraphCleanup(brain).isolatedNodeIds).toEqual(["floating"]);
  });

  it("analyzes only what remains visible after other enabled queries", () => {
    const brain = brainWith(
      ["hub", "core-a", "core-b", "a", "b"],
      [["h-a", "hub", "a"], ["a-b", "a", "b"], ["h-ca", "hub", "core-a"], ["h-cb", "hub", "core-b"], ["ca-cb", "core-a", "core-b"]]
    );
    useNamedQueryStore.getState().upsert({
      id: "hide-b",
      handle: "hideb",
      label: "Hide b",
      origin: "user",
      action: "hide",
      target: "nodes",
      producer: { kind: "pipeline", source: byId(["b"]), effectors: [] },
    });

    expect(analyzeGraphCleanup(brain).nodeIds).toEqual(["a"]);
  });

  // The Inspector asks this on every open: thousands of linked notes overflowed the call stack (obsidian-launch 309).
  it("walks a ring and a chain of thousands of notes without running out of stack", () => {
    const size = 12_000;
    const ring = Array.from({ length: size }, (_, index) => `r${index}`);
    const chain = Array.from({ length: size }, (_, index) => `c${index}`);
    const brain = brainWith(
      [...ring, ...chain],
      [
        ...ring.map((id, index) => [`ring-${index}`, id, ring[(index + 1) % size]!] as const),
        ["ring-chain", "r0", "c0"],
        ...chain.slice(1).map((id, index) => [`chain-${index}`, chain[index]!, id] as const),
      ]
    );

    const { branches } = analyzeGraphCleanup(brain);
    expect(branches.map(({ anchorId, nodeIds, edgeKeys }) => [anchorId, nodeIds.length, edgeKeys.length])).toEqual([["r0", size, size]]);
  });
});

describe("cleanUpGraph", () => {
  it("uses the same anchor query for an individual branch collapse and re-expands it", () => {
    const brain = brainWith(
      ["hub", "core-a", "core-b", "leaf"],
      [["h-leaf", "hub", "leaf"], ["h-ca", "hub", "core-a"], ["h-cb", "hub", "core-b"], ["ca-cb", "core-a", "core-b"]]
    );

    expect(collapseBranch(brain, "hub")).toHaveLength(1);
    expect(selectCollapsedCleanupAnchors(useNamedQueryStore.getState().queries)).toEqual([
      { anchorId: "hub", branchCount: 1, nodeCount: 1 },
    ]);
    expect(evaluateTraversal(brain, useNamedQueryStore.getState().queries).hiddenNodeIds.has("leaf")).toBe(true);

    expandCleanupAt("hub");
    expect(evaluateTraversal(brain, useNamedQueryStore.getState().queries).hiddenNodeIds.has("leaf")).toBe(false);
  });

  it("creates one transient query per anchor and exposes query-derived marker summaries", () => {
    const brain = brainWith(
      ["hub-a", "a-core-1", "a-core-2", "a-leaf", "hub-b", "b-core-1", "b-core-2", "b-leaf"],
      [["a-leaf-edge", "hub-a", "a-leaf"], ["a-c1", "hub-a", "a-core-1"], ["a-c2", "hub-a", "a-core-2"], ["a-core", "a-core-1", "a-core-2"], ["b-leaf-edge", "hub-b", "b-leaf"], ["b-c1", "hub-b", "b-core-1"], ["b-c2", "hub-b", "b-core-2"], ["b-core", "b-core-1", "b-core-2"]]
    );

    const first = cleanUpGraph(brain);
    const queries = useNamedQueryStore.getState().queries;
    expect(first.nodeIds).toEqual(["a-leaf", "b-leaf"]);
    expect(queries.find((item) => item.id === cleanupQueryIdForAnchor("hub-a"))).toMatchObject({ origin: "system", transient: true, action: "hide", target: "both", enabled: true });
    expect(queries.find((item) => item.id === cleanupQueryIdForAnchor("hub-b"))).toMatchObject({ origin: "system", transient: true, action: "hide", target: "both", enabled: true });
    expect(selectCollapsedCleanupAnchors(queries)).toEqual([
      { anchorId: "hub-a", branchCount: 1, nodeCount: 1 },
      { anchorId: "hub-b", branchCount: 1, nodeCount: 1 },
    ]);
    expect(selectCollapsedCleanupAnchors(queries)).toBe(selectCollapsedCleanupAnchors(queries));
    expect(isGraphCleanupActive()).toBe(true);
    expect(graphCleanupNodeCount()).toBe(2);

    expandCleanupAt("hub-a");
    const partiallyRestored = evaluateTraversal(brain, useNamedQueryStore.getState().queries);
    expect(partiallyRestored.hiddenNodeIds).not.toContain("a-leaf");
    expect(partiallyRestored.hiddenNodeIds).toContain("b-leaf");
    expect(selectCollapsedCleanupAnchors(useNamedQueryStore.getState().queries)).toEqual([
      { anchorId: "hub-b", branchCount: 1, nodeCount: 1 },
    ]);

    expandGraphCleanup();
    const restored = evaluateTraversal(brain, useNamedQueryStore.getState().queries);
    expect(restored.hiddenNodeIds.size).toBe(0);
    expect(restored.hiddenEdgeKeys.size).toBe(0);
    expect(isGraphCleanupActive()).toBe(false);
  });

  it("disables the legacy bulk query and keeps disconnected isolates in their own query", () => {
    const brain = brainWith(
      ["hub", "core-a", "core-b", "leaf", "floating"],
      [["h-leaf", "hub", "leaf"], ["h-ca", "hub", "core-a"], ["h-cb", "hub", "core-b"], ["ca-cb", "core-a", "core-b"]]
    );
    useNamedQueryStore.getState().upsert({
      id: GRAPH_CLEANUP_QUERY_ID,
      handle: "legacycleanup",
      label: "Legacy cleanup",
      origin: "system",
      transient: true,
      action: "hide",
      target: "nodes",
      enabled: true,
      producer: { kind: "pipeline", source: byId(["floating"]), effectors: [] },
    });
    cleanUpGraph(brain);

    expect(useNamedQueryStore.getState().queries.find((item) => item.id === GRAPH_CLEANUP_QUERY_ID)?.enabled).toBe(false);
    expect(useNamedQueryStore.getState().queries.find((item) => item.id === GRAPH_CLEANUP_ISOLATES_QUERY_ID)).toMatchObject({ enabled: true });
  });
});
