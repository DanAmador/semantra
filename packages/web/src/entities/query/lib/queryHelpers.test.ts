import { describe, expect, it } from "vitest";

import { queryHandleSet, queryMapById } from "./queryHelpers";

import { byKind } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";

const pipeline = (overrides: Partial<NamedQuery> = {}): NamedQuery => ({
  id: "q1",
  handle: "people",
  producer: { kind: "pipeline", source: byKind("Person"), effectors: [] },
  ...overrides,
});

describe("queryMapById", () => {
  it("indexes queries by id", () => {
    const a = pipeline({ id: "a", handle: "alpha" });
    const b = pipeline({ id: "b", handle: "beta" });

    const map = queryMapById([a, b]);

    expect(map.get("a")).toBe(a);
    expect(map.get("b")).toBe(b);
    expect(map.size).toBe(2);
  });

  it("keeps the last query on id collision", () => {
    const first = pipeline({ id: "dup", handle: "first" });
    const second = pipeline({ id: "dup", handle: "second" });

    const map = queryMapById([first, second]);

    expect(map.size).toBe(1);
    expect(map.get("dup")).toBe(second);
  });

  it("returns an empty map for an empty array", () => {
    const map = queryMapById([]);

    expect(map.size).toBe(0);
  });
});

describe("queryHandleSet", () => {
  it("collects every handle", () => {
    const a = pipeline({ id: "a", handle: "alpha" });
    const b = pipeline({ id: "b", handle: "beta" });

    const handles = queryHandleSet([a, b]);

    expect(handles).toEqual(new Set(["alpha", "beta"]));
  });

  it("dedupes repeated handles", () => {
    const a = pipeline({ id: "a", handle: "same" });
    const b = pipeline({ id: "b", handle: "same" });

    const handles = queryHandleSet([a, b]);

    expect(handles.size).toBe(1);
    expect(handles.has("same")).toBe(true);
  });

  it("returns an empty set for an empty array", () => {
    const handles = queryHandleSet([]);

    expect(handles.size).toBe(0);
  });
});
