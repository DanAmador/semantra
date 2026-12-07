import { describe, expect, it } from "vitest";

import { findQueryWhere } from "./queryTree";

import type { NamedQuery } from "@/entities/query/model/namedQuery";

const remote = (id: string, handle: string): NamedQuery =>
  ({
    id,
    handle,
    producer: { kind: "remote" as const } as NamedQuery["producer"],
  }) as NamedQuery;

describe("findQueryWhere", () => {
  it("finds a top-level query", () => {
    const a = remote("a", "a");
    const b = remote("b", "b");
    expect(findQueryWhere([a, b], (q) => q.handle === "b")).toBe(b);
  });

  it("finds a compound's child, which is not itself a top-level row", () => {
    const child = remote("child", "child");
    const parent: NamedQuery = {
      id: "p",
      handle: "p",
      producer: { kind: "compound" as const, op: "union" as const, children: [child] },
    } as NamedQuery;

    expect(findQueryWhere([parent], (q) => q.handle === "child")).toBe(child);
  });

  it("returns undefined when nothing matches", () => {
    expect(findQueryWhere([remote("a", "a")], (q) => q.handle === "missing")).toBeUndefined();
  });

  it("prefers a match found before descending into a compound's children", () => {
    const child = remote("child", "shared");
    const parent: NamedQuery = {
      id: "p",
      handle: "shared",
      producer: { kind: "compound" as const, op: "union" as const, children: [child] },
    } as NamedQuery;

    expect(findQueryWhere([parent], (q) => q.handle === "shared")).toBe(parent);
  });
});
