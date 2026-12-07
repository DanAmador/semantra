import { describe, expect, it } from "vitest";

import { getCacheKey } from "./pipelineCacheKey";

import type { Effector, Source } from "@/entities/query/model/derivedQuery";

/**
 * Cache-key stability snapshots (QA2). `getCacheKey` backs `pipelineCache`
 * (`pipelineResolvers.ts`), so a changed key format for an EXISTING Source or
 * Effector variant cold-starts every deployed cache — these snapshots pin the
 * exact string for one instance of every current variant so a future refactor
 * can't silently drift the format. If a snapshot below needs updating, that's
 * a signal to double check the cache-key format change is intentional.
 */
describe("getCacheKey — Source variant snapshots", () => {
  const cases: Array<[string, Source]> = [
    ["all", { kind: "all" }],
    ["byId", { kind: "byId", ids: ["b", "a"] }],
    ["byKind", { kind: "byKind", nodeKind: "Person" }],
    ["byEdgeId", { kind: "byEdgeId", keys: ["e2", "e1"] }],
    ["byEdge", { kind: "byEdge", edgeType: "knows", direction: "out" }],
    ["byEdge (no direction)", { kind: "byEdge", edgeType: "knows" }],
    [
      "byQueryResult",
      { kind: "byQueryResult", queryId: "q1", minScore: 0.5 },
    ],
    ["byQueryResult (no minScore)", { kind: "byQueryResult", queryId: "q1" }],
    [
      "not",
      { kind: "not", source: { kind: "byKind", nodeKind: "Person" } },
    ],
    [
      "and",
      {
        kind: "and",
        sources: [
          { kind: "byKind", nodeKind: "Person" },
          { kind: "byKind", nodeKind: "Org" },
        ],
      },
    ],
    [
      "or",
      {
        kind: "or",
        sources: [
          { kind: "byKind", nodeKind: "Person" },
          { kind: "byKind", nodeKind: "Org" },
        ],
      },
    ],
    [
      "edgePattern",
      {
        kind: "edgePattern",
        from: { kind: "byKind", nodeKind: "Person" },
        to: { kind: "byKind", nodeKind: "Org" },
        edgeType: "worksAt",
        direction: "out",
      },
    ],
    [
      "edgePattern (no to/edgeType)",
      {
        kind: "edgePattern",
        from: { kind: "byKind", nodeKind: "Person" },
        direction: "both",
      },
    ],
    [
      "derive",
      {
        kind: "derive",
        source: { kind: "byKind", nodeKind: "Person" },
        effectors: [{ kind: "neighbors", depth: 1, direction: "both" }],
      },
    ],
  ];

  it.each(cases)("%s", (_label, source) => {
    expect(getCacheKey(source, [])).toMatchSnapshot();
  });
});

describe("getCacheKey — Effector variant snapshots", () => {
  const cases: Array<[string, Effector]> = [
    ["neighbors", { kind: "neighbors", depth: 2, direction: "in" }],
    ["filter", { kind: "filter", attr: "year", op: ">", value: "2020" }],
    [
      "not",
      { kind: "not", source: { kind: "byKind", nodeKind: "Person" } },
    ],
    [
      "and",
      { kind: "and", source: { kind: "byKind", nodeKind: "Person" } },
    ],
    ["or", { kind: "or", source: { kind: "byKind", nodeKind: "Person" } }],
  ];

  const baseSource: Source = { kind: "all" };

  it.each(cases)("%s", (_label, effector) => {
    expect(getCacheKey(baseSource, [effector])).toMatchSnapshot();
  });
});

describe("getCacheKey — exact format regression pins", () => {
  // Pinned literal strings (not just snapshots) for the highest-traffic
  // variants, so a diff in the actual format is visible in the test body
  // itself, not just in a snapshot file.
  it("byId sorts ids and reuses getArrayRefKey's bracket form", () => {
    const key = getCacheKey({ kind: "byId", ids: ["b", "a"] }, []);
    expect(key).toBe("byId:[a,b]|");
  });

  it("byKind embeds the kind verbatim", () => {
    expect(getCacheKey({ kind: "byKind", nodeKind: "Person" }, [])).toBe(
      "byKind:Person|"
    );
  });

  it("neighbors effector embeds depth:direction", () => {
    const key = getCacheKey({ kind: "all" }, [
      { kind: "neighbors", depth: 2, direction: "in" },
    ]);
    expect(key).toBe("all|neighbors:2:in");
  });

  it("a path keys each stop as a Source, and its hop limit and routes (#233)", () => {
    const key = getCacheKey(
      {
        kind: "path",
        stops: [
          { kind: "byId", ids: ["b", "a"] },
          { kind: "inGroup", grouping: "grouping:1", group: "field:team=red" },
        ],
        avoid: ["contains"],
        maxHops: 4,
        routes: "all",
      },
      []
    );
    expect(key).toBe('path([byId:[a,b];inGroup:["grouping:1","field:team=red"]],["contains"],4,all)|');
  });

  it("filter effector embeds attr:op:value", () => {
    const key = getCacheKey({ kind: "all" }, [
      { kind: "filter", attr: "year", op: ">", value: "2020" },
    ]);
    expect(key).toBe("all|filter:year:>:2020");
  });
});

/**
 * Type-level fixture (QA2 compile-error verification): a hypothetical added
 * Source variant must fail `pipelineCacheKey.ts` at compile time via
 * `assertNever`, not silently fall through to `JSON.stringify`. This is
 * asserted manually (not compiled) because the switch is exhaustive over the
 * REAL `Source`/`Effector` unions — adding a member here would itself be a
 * compile error, which is the point. Verified by hand:
 *
 *   1. Added `| { kind: "__dummyQA2Test" }` to `Source` in
 *      `entities/query/model/derivedQuery.ts`.
 *   2. `npx tsc --noEmit` failed with:
 *        src/features/scene/derivation/pipelineCacheKey.ts(57,26): error TS2345:
 *        Argument of type '{ kind: "__dummyQA2Test"; }' is not assignable to
 *        parameter of type 'never'.
 *   3. Reverted the dummy variant; `tsc --noEmit` is clean again for this file.
 *
 * To re-verify by hand, uncomment the two lines below, add a matching
 * `| { kind: "__dummyQA2Test" }` arm to `Source`, and confirm `tsc --noEmit`
 * reports this exact call site — then revert both.
 */
// import type { Source as _Source } from "@/entities/query/model/derivedQuery";
// const _typeLevelExhaustivenessFixture: _Source = { kind: "__dummyQA2Test" };
