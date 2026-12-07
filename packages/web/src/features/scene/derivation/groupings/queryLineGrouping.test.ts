import { describe, expect, it, vi } from "vitest";

import {
  computeGroupingMembership,
  type GroupingGraphInput,
  type GroupingQueryLine,
} from "./groupingMembership";

import type { GroupingKey } from "@/entities/query/model/grouping";

/**
 * A Grouping by query lines: every console query line is a Group, and a node is in the first
 * line (in list order) whose results hold it. The lines come from `options.queryLines`, a plain
 * list, so this is pure.
 */

const queries: GroupingKey = { kind: "queries" };
const kind: GroupingKey = { kind: "field", field: "kind" };

const node = (id: string, type: string) => ({ id, label: id, type, properties: { kind: type } });
const INPUT: GroupingGraphInput = {
  nodes: [
    node("a", "code"),
    node("b", "code"),
    node("c", "code"),
    node("d", "doc"),
    node("e", "doc"),
    node("f", "doc"),
    node("g", "doc"),
    node("h", "code"),
  ],
  links: [],
};

const line = (id: string, label: string, ...nodes: string[]): GroupingQueryLine => ({
  id,
  label,
  nodes: new Set(nodes),
});

const compute = (
  lines: readonly GroupingQueryLine[],
  keys: readonly GroupingKey[] = [queries],
  extra: { scope?: ReadonlySet<string> } = {}
) => computeGroupingMembership(INPUT, keys, { queryLines: () => lines, minGroupSize: 1, ...extra });

describe("the queries key", () => {
  it("makes one Group per line, id query:<line id>, labelled by the line", () => {
    const { groups, character } = compute([line("q1", "@code", "a", "b"), line("q2", "@docs", "d", "e")]);
    expect(groups.map((group) => [group.id, group.label, group.memberCount])).toEqual([
      ["query:q1", "@code", 2],
      ["query:q2", "@docs", 2],
      ["query:none", "In no query", 4],
    ]);
    expect(character).toBe("category");
    expect(groups.every((group) => group.character === "category" && !group.other)).toBe(true);
  });

  it("puts a node in the newest line, the last in list order, whose result holds it", () => {
    const inOrder = compute([line("q1", "one", "a", "b"), line("q2", "two", "b", "c")]);
    expect(inOrder.membership.get("a")).toEqual(["query:q1"]);
    expect(inOrder.membership.get("b")).toEqual(["query:q2"]);
    expect(inOrder.membership.get("c")).toEqual(["query:q2"]);
    const swapped = compute([line("q2", "two", "b", "c"), line("q1", "one", "a", "b")]);
    expect(swapped.membership.get("b")).toEqual(["query:q1"]);
    expect(swapped.groups.map((group) => group.id)).toEqual(["query:q2", "query:q1", "query:none"]);
  });

  it("lets a later condition line take its nodes from a load-like line that holds them all", () => {
    const load = line("load", "Load sample", "a", "b", "c", "d", "e", "f", "g", "h");
    const concepts = line("concepts", "Concepts", "d", "e", "f");
    const { groups, membership } = compute([load, concepts]);
    expect(groups.map((group) => [group.id, group.memberCount])).toEqual([
      ["query:load", 5],
      ["query:concepts", 3],
    ]);
    expect(membership.get("d")).toEqual(["query:concepts"]);
    expect(membership.get("a")).toEqual(["query:load"]);
    // A line that loses every node has no Group.
    expect(compute([concepts, load]).groups.map((group) => group.id)).toEqual(["query:load"]);
  });

  it("holds the nodes in no line's result in \"In no query\", quiet (neutral tone)", () => {
    const { groups, membership } = compute([line("q1", "one", "a")]);
    const none = groups.find((group) => group.id === "query:none")!;
    expect(none.label).toBe("In no query");
    expect(none.tone).toEqual({ ramp: "neutral" });
    expect(none.memberCount).toBe(7);
    expect(membership.get("h")).toEqual(["query:none"]);
  });

  it("is all \"In no query\" with no lines", () => {
    const { groups } = compute([]);
    expect(groups.map((group) => [group.id, group.memberCount])).toEqual([["query:none", 8]]);
  });

  it("omits \"In no query\" when every node is in a line", () => {
    const { groups } = compute([line("q1", "all", "a", "b", "c", "d", "e", "f", "g", "h")]);
    expect(groups.map((group) => group.id)).toEqual(["query:q1"]);
  });

  it("makes a line that holds every node of the input quiet (neutral tone), so it does not wash the Scene", () => {
    const load = line("load", "Load sample", "a", "b", "c", "d", "e", "f", "g", "h");
    const some = line("some", "Some", "a", "b");
    const { groups } = compute([load, some]);
    const toneOf = (id: string) => groups.find((group) => group.id === id)?.tone;
    expect(toneOf("query:load")).toEqual({ ramp: "neutral" });
    // A line holding only part of the input keeps the category palette.
    expect(toneOf("query:some")).toBeUndefined();
    // A lone load line is quiet too.
    expect(compute([load]).groups.find((group) => group.id === "query:load")?.tone).toEqual({ ramp: "neutral" });
  });

  it("judges \"every node\" on the line's result against the input, not on the Group's members after precedence", () => {
    const load = line("load", "Load sample", "a", "b", "c", "d", "e", "f", "g", "h");
    // The condition takes d, e, f from the load line: the load Group now has 5 members, but the
    // line's own result still holds every node, so it stays quiet.
    const { groups } = compute([load, line("concepts", "Concepts", "d", "e", "f")]);
    expect(groups.find((group) => group.id === "query:load")).toMatchObject({
      memberCount: 5,
      tone: { ramp: "neutral" },
    });
    expect(groups.find((group) => group.id === "query:concepts")?.tone).toBeUndefined();
  });

  it("measures \"every node\" within the scope", () => {
    const scope = new Set(["a", "d"]);
    const covers = line("covers", "Covers the scope", "a", "d", "zzz");
    const partial = line("partial", "Partial", "a");
    const { groups } = compute([covers, partial], [queries], { scope });
    expect(groups.find((group) => group.id === "query:covers")?.tone).toEqual({ ramp: "neutral" });
    expect(groups.find((group) => group.id === "query:partial")?.tone).toBeUndefined();
  });

  it("never folds a small line into \"other\"", () => {
    const { groups } = computeGroupingMembership(INPUT, [queries], {
      queryLines: () => [line("q1", "tiny", "a"), line("q2", "also tiny", "b")],
    });
    expect(groups.map((group) => group.id)).toEqual(["query:q1", "query:q2", "query:none"]);
    expect(groups.some((group) => group.other)).toBe(false);
  });

  it("keeps ids stable across recomputes and when other lines change", () => {
    const before = compute([line("q1", "one", "a", "b"), line("q2", "two", "d")]);
    const after = compute([line("q1", "renamed", "a"), line("q3", "new", "c"), line("q2", "two", "d")]);
    const ids = (m: typeof before) => new Set(m.groups.map((group) => group.id));
    expect(ids(before).has("query:q1")).toBe(true);
    expect(ids(before).has("query:q2")).toBe(true);
    expect(ids(after).has("query:q1")).toBe(true);
    expect(ids(after).has("query:q2")).toBe(true);
  });

  it("nests with then: each line's nodes split by the next key", () => {
    const { groups, membership } = compute(
      [line("q1", "mixed", "a", "b", "d", "e")],
      [queries, kind]
    );
    expect(groups.map((group) => [group.id, group.level, group.parentId, group.memberCount])).toEqual([
      ["query:q1", 0, null, 4],
      ["query:q1|field:kind=code", 1, "query:q1", 2],
      ["query:q1|field:kind=doc", 1, "query:q1", 2],
      ["query:none", 0, null, 4],
      ["query:none|field:kind=code", 1, "query:none", 2],
      ["query:none|field:kind=doc", 1, "query:none", 2],
    ]);
    expect(membership.get("a")).toEqual(["query:q1", "query:q1|field:kind=code"]);
  });

  it("can sit under another key", () => {
    const { membership } = compute([line("q1", "one", "a", "d")], [kind, queries]);
    expect(membership.get("a")).toEqual(["field:kind=code", "field:kind=code|query:q1"]);
    expect(membership.get("b")).toEqual(["field:kind=code", "field:kind=code|query:none"]);
  });

  it("respects the scope: only scoped nodes are sorted", () => {
    const { groups, membership } = compute(
      [line("q1", "one", "a", "b", "d")],
      [queries],
      { scope: new Set(["a", "d", "e"]) }
    );
    expect(groups.map((group) => [group.id, group.memberCount])).toEqual([
      ["query:q1", 2],
      ["query:none", 1],
    ]);
    expect(membership.has("b")).toBe(false);
  });

  it("reads the lines at most once, and not at all without a queries key", () => {
    const queryLines = vi.fn(() => [line("q1", "one", "a")]);
    computeGroupingMembership(INPUT, [kind], { queryLines });
    expect(queryLines).not.toHaveBeenCalled();
    computeGroupingMembership(INPUT, [queries, queries], { queryLines });
    expect(queryLines).toHaveBeenCalledTimes(1);
  });

  it("works with no queryLines option (nothing is in a line)", () => {
    const { groups } = computeGroupingMembership(INPUT, [queries]);
    expect(groups.map((group) => group.id)).toEqual(["query:none"]);
  });
});
