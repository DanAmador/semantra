import { beforeEach, describe, expect, it } from "vitest";

import { previewEdgeKeysForQuery, queryOwnedPreviewForQuery } from "./previewEdgeKeys";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

describe("previewEdgeKeysForQuery", () => {
  beforeEach(() => useNamedQueryStore.getState().clear());

  it("does not infer incident edges for a one-node preview", () => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("p1", { id: "p1", label: "Person", type: "Person", active: true });
    brain.mutate.addNode("c1", { id: "c1", label: "Company", type: "Company", active: true });
    brain.mutate.addEdge("works-at", "p1", "c1", {
      id: "works-at", source: "p1", target: "c1", type: "works_at", active: true,
    });

    expect(previewEdgeKeysForQuery("not-a-query", ["p1"], brain)).toEqual([]);
  });

  it("uses only a compound's materialized links instead of Seed's incident context", () => {
    const brain = createGraphologyBrain();
    for (const id of ["seed", "neighbor", "unrelated"]) {
      brain.mutate.addNode(id, { id, label: id, type: "Entity", active: true });
    }
    brain.mutate.addEdge("expand-edge", "seed", "neighbor", {
      id: "expand-edge", source: "seed", target: "neighbor", type: "related", active: true,
    });
    brain.mutate.addEdge("unrelated-edge", "seed", "unrelated", {
      id: "unrelated-edge", source: "seed", target: "unrelated", type: "related", active: true,
    });
    const compound = {
      id: "expand",
      handle: "expand",
      producer: {
        kind: "compound" as const,
        op: "union" as const,
        children: [{
          id: "expand:leaf",
          handle: "expandleaf",
          producer: {
            kind: "remote" as const,
            plan: {
              kind: "remote" as const,
              connectorId: "wikidata" as const,
              sourceId: "source",
              sourceName: "Wikidata",
              operation: {
                kind: "lookup" as const,
                entity: { id: "seed", label: "seed" },
                depth: 1 as const,
                direction: "both" as const,
                limit: LOOKUP_LIMIT_DEFAULT,
              },
            },
          },
        }],
      },
    };
    useNamedQueryStore.getState().upsert(compound);
    useNamedQueryStore.getState().setStatus("expandleaf", {
      enabled: true,
      materializations: [{
        sourceId: "source",
        payload: {
          nodes: [{ id: "neighbor", label: "neighbor", type: "Entity" }],
          links: [{ id: "expand-edge", source: "seed", target: "neighbor", type: "related" }],
        },
      }],
    });

    expect(previewEdgeKeysForQuery("expand", ["seed"], brain)).toEqual(["expand-edge"]);
    expect(queryOwnedPreviewForQuery("expand")).toEqual({
      nodeIds: ["neighbor"],
      edgeKeys: ["expand-edge"],
    });
  });
});
