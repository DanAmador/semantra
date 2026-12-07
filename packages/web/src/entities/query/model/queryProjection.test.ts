import { describe, expect, it } from "vitest";

import type { NamedQuery } from "./namedQuery";
import { anyQuery, whereQueries } from "./queryProjection";

const q = (id: string, extra: Partial<NamedQuery> = {}): NamedQuery => ({
  id,
  handle: id,
  producer: { kind: "pipeline", source: { kind: "byId", ids: [] }, effectors: [] },
  ...extra,
});

const queries: NamedQuery[] = [
  q("edge-hide:P86", { action: "hide", origin: "system", target: "edges" }),
  q("kind-hide:Person", { action: "hide", origin: "system" }),
  q("user-1", { origin: "user" }),
];

describe("query projections", () => {
  it("whereQueries returns the matching subset", () => {
    const systemHides = whereQueries(
      (query) => query.origin === "system" && query.action === "hide"
    )(queries);
    expect(systemHides.map((x) => x.id)).toEqual(["edge-hide:P86", "kind-hide:Person"]);
  });

  it("anyQuery derives a boolean flag", () => {
    const hasUser = anyQuery((query) => query.origin === "user");
    expect(hasUser(queries)).toBe(true);
    expect(hasUser([])).toBe(false);
    expect(anyQuery((query) => query.id === "missing")(queries)).toBe(false);
  });
});
