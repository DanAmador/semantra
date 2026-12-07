import { describe, expect, it } from "vitest";

import {
  extractOntologyKindsFromPayload,
  mergeOntologyKinds,
} from "@/entities/ontology/model/graphTaxonomy";

describe("ontologyKinds", () => {
  it("extracts deduplicated node and link kinds from graph payloads", () => {
    const discovered = extractOntologyKindsFromPayload({
      nodes: [
        { id: "node-a", label: "Node A", type: "Person" },
        { id: "node-b", label: "Node B", type: "Person" },
        { id: "node-c", label: "Node C", type: "Company" },
      ],
      links: [
        { id: "edge-1", source: "node-a", target: "node-b", type: "knows" },
        { id: "edge-2", source: "node-a", target: "node-c", type: "works_at" },
        { id: "edge-3", source: "node-b", target: "node-c", type: "works_at" },
      ],
    });

    expect(discovered).toEqual({
      nodeKinds: ["Person", "Company"],
      linkKinds: ["knows", "works_at"],
    });
  });

  it("merges existing and discovered kinds without duplicating entries", () => {
    expect(
      mergeOntologyKinds(["Person", "Company"], ["Company", "Project"])
    ).toEqual(["Person", "Company", "Project"]);
  });
});
