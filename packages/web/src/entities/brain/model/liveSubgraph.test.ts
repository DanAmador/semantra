import { describe, expect, it } from "vitest";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";

describe("getLiveSubgraphForKinds", () => {
  it("returns active nodes of the requested kind and only live incident edges", () => {
    const brain = createGraphologyBrain();

    brain.mutate.addNode("person-1", {
      id: "person-1",
      label: "Person 1",
      type: "Person",
      active: true,
    });
    brain.mutate.addNode("company-1", {
      id: "company-1",
      label: "Company 1",
      type: "Company",
      active: true,
    });
    brain.mutate.addNode("person-2", {
      id: "person-2",
      label: "Person 2",
      type: "Person",
      active: false,
    });

    brain.mutate.addEdge("edge-live", "person-1", "company-1", {
      id: "edge-live",
      source: "person-1",
      target: "company-1",
      type: "works_at",
      active: true,
    });
    brain.mutate.addEdge("edge-inactive-endpoint", "person-1", "person-2", {
      id: "edge-inactive-endpoint",
      source: "person-1",
      target: "person-2",
      type: "knows",
      active: true,
    });

    const subgraph = brain.getLiveSubgraphForKinds({
      nodeKinds: ["Person"],
    });

    expect(subgraph.nodes).toEqual(new Set(["person-1"]));
    expect(subgraph.edges).toEqual(new Set(["edge-live"]));
  });

  it("returns active edges for link-kind previews without forcing nodes into preview", () => {
    const brain = createGraphologyBrain();

    brain.mutate.addNode("a", {
      id: "a",
      label: "A",
      type: "Person",
      active: true,
    });
    brain.mutate.addNode("b", {
      id: "b",
      label: "B",
      type: "Company",
      active: true,
    });

    brain.mutate.addEdge("edge-preview", "a", "b", {
      id: "edge-preview",
      source: "a",
      target: "b",
      type: "relates_to",
      active: true,
    });
    brain.mutate.addEdge("edge-hidden", "a", "b", {
      id: "edge-hidden",
      source: "a",
      target: "b",
      type: "relates_to",
      active: false,
    });

    const subgraph = brain.getLiveSubgraphForKinds({
      linkKinds: ["relates_to"],
    });

    expect(subgraph.nodes).toEqual(new Set());
    expect(subgraph.edges).toEqual(new Set(["edge-preview"]));
  });
});
