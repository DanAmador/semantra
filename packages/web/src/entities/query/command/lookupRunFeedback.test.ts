import { describe, expect, it } from "vitest";

import { describeLookupRun, lookupRunSubjectForResult } from "./lookupRunFeedback";

import type { ConnectorId } from "@/entities/query/model/connector";
import { resultIdForNamedQuery, type NamedQuery } from "@/entities/query/model/namedQuery";
import { LOOKUP_LIMIT_DEFAULT, type RemoteOperation } from "@/entities/query/model/remoteQuery";

const remoteQuery = (
  id: string,
  operation: RemoteOperation,
  extra: Partial<NamedQuery> = {}
): NamedQuery => ({
  id,
  handle: id,
  origin: "user",
  producer: {
    kind: "remote",
    plan: {
      kind: "remote",
      connectorId: "wikidata" as ConnectorId,
      sourceId: "wd-1",
      sourceName: "Wikidata",
      operation,
    },
  },
  ...extra,
});

const lookup = (depth: 0 | 1 | 2): RemoteOperation => ({
  kind: "lookup",
  entity: { id: "Q7259", label: "Ada Lovelace" },
  depth,
  direction: "both",
  limit: LOOKUP_LIMIT_DEFAULT,
});

describe("lookupRunSubjectForResult", () => {
  it("names the entity a user lookup centred on, and how far out it reached", () => {
    const query = remoteQuery("remote:wd-1:ada", lookup(1));
    expect(lookupRunSubjectForResult(resultIdForNamedQuery(query), [query])).toEqual({
      label: "Ada Lovelace",
      depth: 1,
    });
  });

  it("finds a lookup nested inside a compound query", () => {
    const child = remoteQuery("remote:wd-1:ada", lookup(0));
    const group: NamedQuery = {
      id: "group",
      handle: "group",
      producer: { kind: "compound", op: "union", children: [child] },
    };
    expect(lookupRunSubjectForResult(resultIdForNamedQuery(child), [group])).toEqual({
      label: "Ada Lovelace",
      depth: 0,
    });
  });

  it("has no subject for anything else", () => {
    const system = remoteQuery("load-all:wd-1", lookup(1), { origin: "system" });
    const path = remoteQuery("remote:wd-1:path", {
      kind: "path",
      sources: [{ id: "Q7259", label: "Ada Lovelace" }],
      targets: [{ id: "Q5", label: "human" }],
    });
    const queries = [system, path];
    expect(lookupRunSubjectForResult(resultIdForNamedQuery(system), queries)).toBeNull();
    expect(lookupRunSubjectForResult(resultIdForNamedQuery(path), queries)).toBeNull();
    expect(lookupRunSubjectForResult("named:unknown", queries)).toBeNull();
  });
});

describe("describeLookupRun", () => {
  const ada1 = { label: "Ada Lovelace", depth: 1 } as const;

  it("names the entity and counts its neighbors when all of it is new", () => {
    expect(describeLookupRun({ subject: ada1, added: 24, resultSize: 24 })).toBe(
      "Added Ada Lovelace and 23 neighbors"
    );
    expect(describeLookupRun({ subject: ada1, added: 2, resultSize: 2 })).toBe(
      "Added Ada Lovelace and 1 neighbor"
    );
  });

  it("says what grew around the entity when part of the neighbourhood was already here", () => {
    expect(describeLookupRun({ subject: ada1, added: 5, resultSize: 24 })).toBe(
      "Added 5 nodes around Ada Lovelace"
    );
    expect(describeLookupRun({ subject: ada1, added: 1, resultSize: 24 })).toBe(
      "Added 1 node around Ada Lovelace"
    );
  });

  it("names a lone entity", () => {
    expect(
      describeLookupRun({ subject: { label: "Ada Lovelace", depth: 0 }, added: 1, resultSize: 1 })
    ).toBe("Added Ada Lovelace");
    expect(describeLookupRun({ subject: ada1, added: 1, resultSize: 1 })).toBe(
      "Added Ada Lovelace"
    );
  });

  it("does not call two-step results neighbors", () => {
    expect(
      describeLookupRun({ subject: { label: "Ada Lovelace", depth: 2 }, added: 58, resultSize: 58 })
    ).toBe("Added Ada Lovelace and 57 nodes nearby");
  });

  // #60 review I4: more growth than the lookup returned means something else landed in the
  // same window (a restore, a second fetch); naming only the lookup would misreport it.
  it("names nothing when the scene grew by more than the lookup returned", () => {
    expect(describeLookupRun({ subject: ada1, added: 300, resultSize: 75 })).toBeNull();
    expect(describeLookupRun({ subject: { label: "Ada Lovelace", depth: 0 }, added: 2, resultSize: 1 })).toBeNull();
  });

  it("has nothing to announce when nothing was added", () => {
    expect(describeLookupRun({ subject: ada1, added: 0, resultSize: 24 })).toBeNull();
  });

  it("never uses an em dash", () => {
    for (const added of [1, 5, 24]) {
      expect(describeLookupRun({ subject: ada1, added, resultSize: 24 }) ?? "").not.toContain("—");
    }
  });
});
