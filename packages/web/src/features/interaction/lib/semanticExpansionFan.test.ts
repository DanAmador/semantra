import { describe, expect, it } from "vitest";

import { directNewExpansionItems } from "./semanticExpansionFan";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";


describe("directNewExpansionItems", () => {
  it("uses Wikidata PIDs rather than display labels for relation sectors", () => {
    const brain = createGraphologyBrain();
    for (const id of ["parent", "child-a", "child-b"]) {
      brain.mutate.addNode(id, { id, label: id, type: "entity", active: true });
    }
    brain.mutate.addEdge("a", "parent", "child-a", {
      id: "a",
      source: "parent",
      target: "child-a",
      type: "same display label",
      properties: { wikidataPropertyId: "P31" },
    });
    brain.mutate.addEdge("b", "parent", "child-b", {
      id: "b",
      source: "parent",
      target: "child-b",
      type: "same display label",
      properties: { wikidataPropertyId: "P279" },
    });

    expect(directNewExpansionItems(brain, "parent", new Set(["child-a", "child-b"]))).toEqual([
      { nodeId: "child-a", relationshipKey: "P31", propertyId: "P31" },
      { nodeId: "child-b", relationshipKey: "P279", propertyId: "P279" },
    ]);
  });
});
