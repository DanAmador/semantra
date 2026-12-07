import { describe, expect, it } from "vitest";

import { groupMembers, legendTree, legendView, regionCount, trunkGroupIds } from "./legendRows";

import type { GroupingGroup } from "@/features/scene/derivation/groupings/groupingMembership";

const group = (
  id: string,
  memberCount: number,
  patch: Partial<GroupingGroup> = {}
): GroupingGroup => ({
  id,
  label: id.split("|").at(-1)!,
  level: id.split("|").length - 1,
  parentId: id.includes("|") ? id.slice(0, id.lastIndexOf("|")) : null,
  memberCount,
  keyIndex: 0,
  character: "structural",
  other: false,
  ...patch,
});

// folder then community: `src` (with two communities), `docs`, and a tiny "other".
const GROUPS: GroupingGroup[] = [
  group("docs", 3),
  group("src", 6),
  group("src|small", 2, { character: "category", keyIndex: 1 }),
  group("src|big", 4, { character: "category", keyIndex: 1 }),
  group("other:0", 1, { other: true, label: "other" }),
];
const MEMBERSHIP = new Map<string, readonly string[]>([
  ["a", ["src", "src|big"]],
  ["b", ["src", "src|big"]],
  ["c", ["src", "src|big"]],
  ["d", ["src", "src|big"]],
  ["e", ["src", "src|small"]],
  ["f", ["src", "src|small"]],
  ["g", ["docs"]],
  ["h", ["docs"]],
  ["i", ["docs"]],
  ["j", ["other:0"]],
]);

describe("the legend's rows", () => {
  it("lists a Grouping by query lines' Groups in the lines' order, \"In no query\" last, not by size", () => {
    const lines = [
      group("query:q1", 1, { label: "first", character: "category" }),
      group("query:q2", 5, { label: "second", character: "category" }),
      group("query:none", 9, { label: "In no query", character: "category", tone: { ramp: "neutral" } }),
    ];
    const spec = { keys: [{ kind: "queries" as const }] };
    expect(legendTree({ groups: lines, spec }).map((row) => row.name)).toEqual(["first", "second", "In no query"]);
    // Without the key the same Groups list by size.
    expect(legendTree({ groups: lines }).map((row) => row.name)).toEqual(["In no query", "second", "first"]);
  });

  it("keeps Bands in the range's order, lowest first and no value last, whatever their sizes (#211)", () => {
    const bands = [
      group("b0", 1, { label: "0 to 25", character: "category", tone: { ramp: "one-hue", at: 0.125 } }),
      group("b2", 2, { label: "50 to 75", character: "category", tone: { ramp: "one-hue", at: 0.625 } }),
      group("b3", 7, { label: "75 to 100", character: "category", tone: { ramp: "one-hue", at: 0.875 } }),
      group("none", 9, { label: "no value", character: "category", tone: { ramp: "neutral" } }),
    ];
    expect(legendTree({ groups: bands }).map((row) => row.name)).toEqual(["0 to 25", "50 to 75", "75 to 100", "no value"]);
  });

  it("sorts siblings by size, other last, children under their parent", () => {
    const tree = legendTree({ groups: GROUPS });
    expect(tree.map((row) => `${"  ".repeat(row.depth)}${row.id}`)).toEqual([
      "src",
      "  src|big",
      "  src|small",
      "docs",
      "other:0",
    ]);
    expect(tree[0]).toMatchObject({ name: "src", count: 6, childCount: 2 });
  });

  it("shows children only under an expanded parent, or when the filter matches them", () => {
    const tree = legendTree({ groups: GROUPS });
    const collapsed = legendView(tree, { expanded: new Set(), filter: "", limit: 12 });
    expect(collapsed.rows.map((row) => row.id)).toEqual(["src", "docs", "other:0"]);
    const open = legendView(tree, { expanded: new Set(["src"]), filter: "", limit: 12 });
    expect(open.rows.map((row) => row.id)).toEqual(["src", "src|big", "src|small", "docs", "other:0"]);
    const filtered = legendView(tree, { expanded: new Set(), filter: "SMA", limit: 12 });
    expect(filtered.rows.map((row) => row.id)).toEqual(["src", "src|small"]);
  });

  it("limits the top level and says how many smaller Groups are left", () => {
    const tree = legendTree({ groups: GROUPS });
    const view = legendView(tree, { expanded: new Set(), filter: "", limit: 2 });
    expect(view.rows.map((row) => row.id)).toEqual(["src", "docs"]);
    expect(view.moreCount).toBe(1);
  });

  it("opens a trunk: a Group with sub-Groups holding most of the nodes, as the map's names do", () => {
    const tree = legendTree({ groups: GROUPS });
    // src holds 6 of 10 nodes and has sub-Groups; docs has none.
    expect([...trunkGroupIds(tree)]).toEqual(["src"]);
    const nested = legendTree({
      groups: [group("a", 9), group("a|b", 8), group("a|b|c", 5), group("a|b|d", 3), group("e", 1)],
    });
    expect([...trunkGroupIds(nested)]).toEqual(["a", "a|b"]);
  });

  it("lists each Group's members, sub-Groups included", () => {
    const members = groupMembers({ membership: MEMBERSHIP });
    expect(members.get("src")).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(members.get("src|small")).toEqual(["e", "f"]);
    expect(members.get("docs")).toEqual(["g", "h", "i"]);
  });

  it("counts the territories on the map: the innermost Groups", () => {
    expect(regionCount({ membership: MEMBERSHIP })).toBe(4);
  });
});
