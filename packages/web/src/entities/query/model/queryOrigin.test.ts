import { describe, expect, it } from "vitest";

import { byId, byKind, type DerivedQuery } from "./derivedQuery";
import { isQueryFolder, isSerializableQuery, isSystemQuery, isUserQuery, queryRole } from "./queryOrigin";

const query = (overrides: Partial<DerivedQuery>): DerivedQuery => ({
  id: "q1",
  source: byKind("Person"),
  effectors: [],
  action: "highlight",
  ...overrides,
});

describe("isSystemQuery", () => {
  it("treats an authored query (no origin, plain id) as a user query", () => {
    const q = query({ id: "composed:root", origin: "user" });
    expect(isSystemQuery(q)).toBe(false);
    expect(isUserQuery(q)).toBe(true);
  });

  it("respects an explicit system origin", () => {
    expect(isSystemQuery(query({ origin: "system" }))).toBe(true);
  });

  it("treats transient (hover) queries as system", () => {
    expect(isSystemQuery(query({ transient: true }))).toBe(true);
  });

  it("falls back to id prefixes for untagged machinery", () => {
    expect(isSystemQuery(query({ id: "selection:abc", origin: undefined }))).toBe(true);
    expect(isSystemQuery(query({ id: "kind-hide:Person", origin: undefined }))).toBe(true);
    expect(isSystemQuery(query({ id: "view:dim:proj-1", origin: undefined }))).toBe(true);
  });

  it("defaults a plain untagged query to user", () => {
    expect(isSystemQuery(query({ id: "query:effect:xyz", source: byId(["n1"]) }))).toBe(
      false
    );
  });
});

/**
 * `isSystemQuery` is now rewired through `queryRole` for its id-prefix
 * fallback path. This proves the rewire is behavior-identical to the old,
 * directly-inlined prefix-list implementation for every prefix the old code
 * recognized, crossed with origin/transient combinations (which short-circuit
 * before the prefix fallback is ever consulted).
 */
const SYSTEM_PREFIXES = [
  "selection:",
  "kind-hide:",
  "view:",
  "semantic-highlight:",
  "semantic-dim:",
] as const;

const oldIsSystemQuery = (q: {
  id: string;
  origin?: "user" | "system";
  transient?: boolean;
}): boolean => {
  if (q.origin) return q.origin === "system";
  if (q.transient) return true;
  return SYSTEM_PREFIXES.some((prefix) => q.id.startsWith(prefix));
};

describe("isSystemQuery rewire through queryRole — parity with old prefix-list implementation", () => {
  const originCombos: Array<{ origin?: "user" | "system"; transient?: boolean }> = [
    { origin: undefined, transient: undefined },
    { origin: undefined, transient: true },
    { origin: undefined, transient: false },
    { origin: "user", transient: undefined },
    { origin: "user", transient: true },
    { origin: "system", transient: undefined },
    { origin: "system", transient: false },
  ];

  for (const prefix of SYSTEM_PREFIXES) {
    for (const combo of originCombos) {
      const id = `${prefix}abc123`;
      const label = `prefix=${prefix} origin=${combo.origin ?? "none"} transient=${combo.transient ?? "none"}`;
      it(`matches old implementation: ${label}`, () => {
        const q = query({ id, ...combo });
        expect(isSystemQuery(q)).toBe(oldIsSystemQuery(q));
      });
    }
  }

  it("classifies each system prefix into its expected explicit role", () => {
    expect(queryRole({ id: "selection:abc" })).toBe("selection");
    expect(queryRole({ id: "kind-hide:Person" })).toBe("system-projection");
    expect(queryRole({ id: "view:dim:proj-1" })).toBe("system-projection");
    expect(queryRole({ id: "semantic-highlight:x" })).toBe("system-projection");
    expect(queryRole({ id: "semantic-dim:x" })).toBe("system-projection");
    expect(queryRole({ id: "query:effect:xyz" })).toBe("structural");
  });

  it("an explicit role wins over id-prefix inference", () => {
    expect(queryRole({ id: "selection:abc", role: "group" })).toBe("group");
    expect(queryRole({ id: "query:effect:xyz", role: "system-projection" })).toBe(
      "system-projection"
    );
  });
});

describe("isQueryFolder", () => {
  // A Query folder is stored with the legacy role "group" (#125): saved scenes keep loading.
  it("reads the stored role, not the id or the producer", () => {
    expect(isQueryFolder({ id: "group:abc", role: "group" })).toBe(true);
    expect(isQueryFolder({ id: "folder-anything", role: "group" })).toBe(true);
    expect(isQueryFolder({ id: "group:abc" })).toBe(false);
    expect(isQueryFolder({ id: "grouping:abc", role: "structural" })).toBe(false);
    expect(isQueryFolder({ id: "selection:abc" })).toBe(false);
  });
});

describe("isSerializableQuery: the live Group by", () => {
  it("saves the live Group by with the Workspace, though it is a system query", () => {
    expect(isSerializableQuery({ id: "grouping:live", origin: "system", producer: { kind: "grouping" } })).toBe(true);
  });

  it("still drops any other system Grouping line", () => {
    expect(isSerializableQuery({ id: "grouping:other", origin: "system", producer: { kind: "grouping" } })).toBe(false);
    expect(isSerializableQuery({ id: "grouping:other", origin: "system" })).toBe(false);
  });
});
