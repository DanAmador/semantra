import { describe, expect, it } from "vitest";

import { queriesFetching } from "./datasetPageModel";

import type { NamedQuery } from "@/entities/query/model/namedQuery";
import type { RemoteOperation } from "@/entities/query/model/remoteQuery";

const ENTITY = { id: "Q1", label: "Ada Lovelace" };
const LOOKUP: RemoteOperation = { kind: "lookup", entity: ENTITY, depth: 1, direction: "both", limit: 10 };

const remote = (id: string, sourceId: string, extra: Partial<NamedQuery> = {}): NamedQuery => ({
  id,
  handle: id,
  producer: { kind: "remote", plan: { kind: "remote", connectorId: "wikidata", sourceId, sourceName: sourceId, operation: LOOKUP } },
  ...extra,
});

// #205: a live Dataset's page says how many of the person's Queries brought its nodes in.
describe("queriesFetching", () => {
  it("counts the person's own Queries that fetch from the Dataset, through a Query they hold too", () => {
    const queries: NamedQuery[] = [
      remote("q-find", "wd-1"),
      remote("q-other", "wd-2"),
      {
        id: "q-both",
        handle: "q-both",
        producer: { kind: "compound", op: "union", children: [remote("q-both-a", "wd-2"), remote("q-both-b", "wd-1")] },
      },
      // The system's own rows are not the person's.
      remote("q-system", "wd-1", { origin: "system" }),
      remote("selection:current", "wd-1"),
    ];
    expect(queriesFetching(queries, "wd-1").map((query) => query.id)).toEqual(["q-find", "q-both"]);
    expect(queriesFetching(queries, "wd-3")).toEqual([]);
  });
});
