import { describe, expect, it } from "vitest";

import {
  resultIdForNamedQuery,
  slugifyHandle,
  userQueryLabelsDefault,
  statusIsDone,
  uniqueHandle,
  type NamedQuery,
  type NamedQueryStatus,
  type RemoteProducer,
} from "./namedQuery";

import { byKind } from "@/entities/query/model/derivedQuery";

const pipeline = (overrides: Partial<NamedQuery> = {}): NamedQuery => ({
  id: "q1",
  handle: "people",
  producer: { kind: "pipeline", source: byKind("Person"), effectors: [] },
  ...overrides,
});

describe("namedQuery identity helpers", () => {
  it("uses an explicit result id before deriving one from the producer", () => {
    expect(resultIdForNamedQuery(pipeline({ resultId: "named:sink:s1" }))).toBe(
      "named:sink:s1"
    );
  });

  it("derives distinct remote result ids from query id, not operation text", () => {
    // Both plans are byte-identical — only the query id differs, which is the
    // whole point: the result id must key off identity, not operation content.
    const semantic = (): RemoteProducer => ({
      kind: "remote",
      plan: {
        kind: "remote",
        connectorId: "imported",
        sourceId: "s1",
        sourceName: "S1",
        operation: { kind: "semantic", text: "test", threshold01: 0.5, limit: 10 },
      },
    });
    const remote1: NamedQuery = { id: "uuid-1", handle: "remote1", producer: semantic() };
    const remote2: NamedQuery = { id: "uuid-2", handle: "remote2", producer: semantic() };
    expect(resultIdForNamedQuery(remote1)).toBe("named:remote:uuid-1");
    expect(resultIdForNamedQuery(remote2)).toBe("named:remote:uuid-2");
  });

  it("gives a Grouping a synthetic named: result id, like a pipeline", () => {
    const grouping: NamedQuery = {
      id: "grouping:g1",
      handle: "groupfolder",
      producer: { kind: "grouping", keys: [{ kind: "folder" }], arrange: true, outline: true },
    };
    expect(resultIdForNamedQuery(grouping)).toBe("named:grouping:g1");
    expect(userQueryLabelsDefault(grouping.producer)).toBeUndefined();
  });

  it("derives memorable default handles from significant words", () => {
    expect(slugifyHandle("who founded the company")).toBe("whofoundedcompany");
    expect(slugifyHandle("the, a, of")).toBe("theaof");
    expect(slugifyHandle("?!")).toBe("query");
  });

  it("deduplicates handles with numeric suffixes", () => {
    const taken = new Set(["climaterisk", "climaterisk2"]);
    expect(uniqueHandle("Climate Risk", taken)).toBe("climaterisk3");
  });
});

describe("NamedQuery.role", () => {
  it("accepts exactly the four defined role members", () => {
    const structural: NamedQuery = pipeline({ role: "structural" });
    const selection: NamedQuery = pipeline({ role: "selection" });
    // "group" is a Query folder's stored role (legacy name, see `QUERY_FOLDER_ROLE`).
    const queryFolder: NamedQuery = pipeline({ role: "group" });
    const systemProjection: NamedQuery = pipeline({ role: "system-projection" });
    expect([structural, selection, queryFolder, systemProjection].map((q) => q.role)).toEqual([
      "structural",
      "selection",
      "group",
      "system-projection",
    ]);
  });

  it("has no 'hover' role — hover ethereal is TanStack-only", () => {
    // @ts-expect-error "hover" is deliberately not a member of the role union.
    const invalid: NamedQuery = pipeline({ role: "hover" });
    expect(invalid).toBeTruthy();
  });
});

describe("RemoteProducer", () => {
  it("carries one typed connector-neutral plan", () => {
    const remote: RemoteProducer = {
      kind: "remote",
      plan: { kind: "remote", connectorId: "wikidata", sourceId: "wd", sourceName: "Wikidata", operation: { kind: "load" } },
    };
    expect(remote.plan.operation.kind).toBe("load");
  });
});

// A completed compound parent carries only `{ count }` on its own status (children hold the
// materializations); `statusIsDone` must recognize that shape via `count != null`.
describe("statusIsDone (compound-completion)", () => {
  it("is true for a compound whose status carries only a count (no materializations/results)", () => {
    const done: NamedQueryStatus = { count: 3 };
    expect(statusIsDone(done)).toBe(true);
  });

  it("is true for a compound that legitimately completed with count 0", () => {
    const doneEmpty: NamedQueryStatus = { count: 0 };
    expect(statusIsDone(doneEmpty)).toBe(true);
  });

  it("is false for a not-yet-run / empty producer status (no count, no materializations)", () => {
    expect(statusIsDone(undefined)).toBe(false);
    expect(statusIsDone({})).toBe(false);
    expect(statusIsDone({ enabled: true })).toBe(false);
  });

  it("stays true for the materializations signal", () => {
    expect(
      statusIsDone({
        materializations: [
          { payload: { nodes: [{ id: "n1" }] } } as never,
        ],
      })
    ).toBe(true);
  });

  // DX24: an all-already-in-scene remote run stores a DEFINED-but-empty
  // `materializations: []` — the run completed, there was just nothing to spawn.
  // Presence, not length, is the marker; testing length would flip it back to idle.
  it("is true for a DEFINED-but-empty materializations array (DX24)", () => {
    expect(statusIsDone({ materializations: [] })).toBe(true);
  });
});

// #58 (audit F02: after the first expand 1 of 74 nodes had a label): a query the user
// authors to BRING NODES IN names them. Per-query `labelsEnabled`, which the T toggle flips;
// never a result-sized system authority (2026-07-24 label ruling). #150 (owner ruling 9)
// reverses that for `expand`: see below.
describe("userQueryLabelsDefault", () => {
  const remote = (operation: RemoteProducer["plan"]["operation"]): NamedQuery["producer"] => ({
    kind: "remote",
    plan: { kind: "remote", connectorId: "wikidata", sourceId: "wd-1", sourceName: "Wikidata", operation },
  });

  it("labels what a lookup, path or match brings in", () => {
    const entity = { id: "Q7259", label: "Ada Lovelace" };
    expect(
      userQueryLabelsDefault(
        remote({ kind: "lookup", entity, depth: 1, direction: "both", limit: 80 })
      )
    ).toBe(true);
    expect(userQueryLabelsDefault(remote({ kind: "path", sources: [entity], targets: [entity] }))).toBe(true);
    expect(
      userQueryLabelsDefault(remote({ kind: "match", type: entity, predicates: [], limit: 80 }))
    ).toBe(true);
  });

  it("leaves an expand's new nodes unlabelled (owner, #150)", () => {
    const anchor = { id: "Q7259", label: "Ada Lovelace" };
    const property = { id: "P19", label: "place of birth" };
    expect(
      userQueryLabelsDefault(remote({ kind: "expand", anchor, property, direction: "out", limit: 80 })),
    ).toBeUndefined();
  });

  it("the node menu's Expand gesture forces unlabelled even on a lookup plan (#150)", () => {
    const entity = { id: "Q7259", label: "Ada Lovelace" };
    expect(
      userQueryLabelsDefault(
        remote({ kind: "lookup", entity, depth: 1, direction: "both", limit: 80 }),
        "expand",
      ),
    ).toBeUndefined();
  });

  it("leaves a whole-source load unlabelled: that would be a result-sized label flood", () => {
    expect(userQueryLabelsDefault(remote({ kind: "load" }))).toBeUndefined();
  });

  it("leaves lenses, sinks and groups to their own action or to the T toggle", () => {
    expect(userQueryLabelsDefault(pipeline().producer)).toBeUndefined();
    expect(
      userQueryLabelsDefault({
        kind: "sink",
        text: "x",
        threshold01: 0.5,
        limit: 10,
        scope: { kind: "scene" },
      } as unknown as NamedQuery["producer"])
    ).toBeUndefined();
    expect(
      userQueryLabelsDefault({ kind: "compound", op: "union", children: [] })
    ).toBeUndefined();
  });
});
