import { describe, expect, it } from "vitest";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";

describe("getHopSubgraph", () => {
  it("unions multiple anchors and reports missing anchors", () => {
    const brain = createGraphologyBrain();

    brain.mutate.addNode("a", { id: "a", label: "A", type: "Person", active: true });
    brain.mutate.addNode("b", { id: "b", label: "B", type: "Person", active: true });
    brain.mutate.addNode("c", { id: "c", label: "C", type: "Person", active: true });
    brain.mutate.addNode("d", { id: "d", label: "D", type: "Person", active: true });

    brain.mutate.addEdge("a-b", "a", "b", {
      id: "a-b",
      source: "a",
      target: "b",
      type: "knows",
      active: true,
    });
    brain.mutate.addEdge("c-d", "c", "d", {
      id: "c-d",
      source: "c",
      target: "d",
      type: "knows",
      active: true,
    });

    const result = brain.getHopSubgraph(["a", "c", "missing-node"], { hops: 1 });

    expect(result.nodes).toEqual(new Set(["a", "b", "c", "d"]));
    expect(result.edges).toEqual(new Set(["a-b", "c-d"]));
    expect(result.missingAnchors).toEqual(["missing-node"]);
  });

  it("does not reach nodes only connected through an edge kind excluded by edgeFilter", () => {
    const brain = createGraphologyBrain();

    // anchor -> allowed -> mid -> filtered-out -> far
    brain.mutate.addNode("anchor", { id: "anchor", label: "Anchor", type: "Person", active: true });
    brain.mutate.addNode("mid", { id: "mid", label: "Mid", type: "Person", active: true });
    brain.mutate.addNode("far", { id: "far", label: "Far", type: "Person", active: true });

    brain.mutate.addEdge("anchor-mid", "anchor", "mid", {
      id: "anchor-mid",
      source: "anchor",
      target: "mid",
      type: "knows",
      active: true,
    });
    brain.mutate.addEdge("mid-far", "mid", "far", {
      id: "mid-far",
      source: "mid",
      target: "far",
      type: "blocked_kind",
      active: true,
    });

    const result = brain.getHopSubgraph(["anchor"], {
      hops: 2,
      edgeFilter: ["knows"],
    });

    // "far" is only reachable by crossing the "blocked_kind" edge, which is
    // excluded by edgeFilter — it must NOT appear even though it's within
    // the hop-2 budget via the hand-rolled BFS.
    expect(result.nodes).toEqual(new Set(["anchor", "mid"]));
    expect(result.edges).toEqual(new Set(["anchor-mid"]));
    expect(result.nodes.has("far")).toBe(false);
  });
});
