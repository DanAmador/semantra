import { beforeEach, describe, expect, it } from "vitest";

import { revertWikidataJob } from "./provenance";

import { useGraphStore } from "@/entities/brain/store";

const brain = () => useGraphStore.getState().brain;

const resetGraph = () => {
  const b = brain();
  const edges: string[] = [];
  b.graph.forEachEdge((key) => edges.push(key));
  for (const key of edges) if (b.graph.hasEdge(key)) b.mutate.dropEdge(key);
  const nodes: string[] = [];
  b.graph.forEachNode((id) => nodes.push(id));
  for (const id of nodes) if (b.graph.hasNode(id)) b.mutate.dropNode(id);
  useGraphStore.setState({ sourceIndex: new Map() });
};

const addNode = (id: string, runs: string[]) =>
  brain().mutate.addNode(id, {
    label: id,
    properties: { provenanceRunIds: runs },
  } as never);

const addEdge = (key: string, source: string, target: string, type: string, runs: string[]) =>
  brain().mutate.addEdge(key, source, target, {
    type,
    properties: { provenanceRunIds: runs },
  } as never);

const provenanceOf = (id: string): string[] => {
  const attrs = brain().graph.getNodeAttributes(id);
  const runs = (attrs?.properties as { provenanceRunIds?: unknown } | undefined)
    ?.provenanceRunIds;
  return Array.isArray(runs) ? runs.map(String) : [];
};

describe("revertWikidataJob", () => {
  beforeEach(resetGraph);

  it("keeps a node still connected by another run's edge (does not delete a connected node)", () => {
    // Seed run A creates X; expansion run B adds Y and edge X→Y (type P1) but does
    // NOT re-stamp the pre-existing X. Reverting A must not delete X — a surviving
    // edge from run B still connects it to Y.
    addNode("X", ["A"]);
    addNode("Y", ["B"]);
    addEdge("X->Y", "X", "Y", "P1", ["B"]);

    revertWikidataJob("A");

    expect(brain().graph.hasNode("X")).toBe(true);
    expect(brain().graph.hasNode("Y")).toBe(true);
    expect(brain().graph.hasEdge("X->Y")).toBe(true);
    // A's reference is stripped; the node survives on the strength of B's edge.
    expect(provenanceOf("X")).toEqual([]);
  });

  it("drops a leaf node and its edge when the only run referencing it is reverted", () => {
    // Y is a pure product of run B: its only edge is X→Y (run B). Reverting B must
    // drop the edge and Y, while keeping X (untouched by B).
    addNode("X", ["A"]);
    addNode("Y", ["B"]);
    addEdge("X->Y", "X", "Y", "P1", ["B"]);

    revertWikidataJob("B");

    expect(brain().graph.hasNode("Y")).toBe(false);
    expect(brain().graph.hasEdge("X->Y")).toBe(false);
    expect(brain().graph.hasNode("X")).toBe(true);
  });

  it("keeps a node co-owned by another run (existing provenance ref-count path)", () => {
    addNode("Y", ["B", "C"]);
    revertWikidataJob("B");
    expect(brain().graph.hasNode("Y")).toBe(true);
    expect(provenanceOf("Y")).toEqual(["C"]);
  });

  it("drops a fully-orphaned node whose last run is reverted", () => {
    addNode("Z", ["B"]);
    revertWikidataJob("B");
    expect(brain().graph.hasNode("Z")).toBe(false);
  });
});
