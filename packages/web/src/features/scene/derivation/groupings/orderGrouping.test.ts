import { describe, expect, it } from "vitest";

import { computeGroupingMembership, NO_VALUE_LABEL, type GroupingGraphInput } from "./groupingMembership";

import type { GroupingKey } from "@/entities/query/model/grouping";
import { MAX_ORDER_STEPS, comparePredicate, timelineThresholds } from "@/entities/query/model/orderSteps";
import { blockFor, type OrderedTimelineSpec } from "@/features/scene/sequence/orderedTimeline";

/**
 * The `order` key: the steps of an ordered field are Groups. A node's Group is the Block whose
 * hide filter (`value > threshold`) first shows it, so these tests build the Timeline's Blocks
 * from the same values and ask each Block which nodes it shows.
 */

const input = (values: Array<[string, unknown]>): GroupingGraphInput => ({
  nodes: values.map(([id, value]) => ({ id, label: id, properties: value === undefined ? {} : { v: value } })),
  links: [],
});

const keyOf = (unit?: "week" | "month"): GroupingKey => ({ kind: "order", field: "v", ...(unit ? { unit } : {}) });

/** The Block (by label) that first shows each node, worked out the way the hide queries filter. */
const firstShown = (data: GroupingGraphInput, unit?: "week" | "month") => {
  const raw = data.nodes.map((node) => node.properties?.v);
  const thresholds = timelineThresholds(raw, MAX_ORDER_STEPS, unit);
  const spec: OrderedTimelineSpec = { id: "t", title: "t", orderBy: "v", ...thresholds };
  const shown = new Map<string, string>();
  thresholds.values.forEach((value, index) => {
    for (const node of data.nodes) {
      const own = node.properties?.v;
      if (own === undefined || shown.has(node.id)) continue;
      if (!comparePredicate(own, ">", value)) shown.set(node.id, blockFor(spec, value, index, "h").label!);
    }
  });
  return shown;
};

const groupLabels = (data: GroupingGraphInput, key: GroupingKey) => {
  const { groups, membership } = computeGroupingMembership(data, [key]);
  const labelById = new Map(groups.map((group) => [group.id, group.label]));
  return { groups, labels: new Map([...membership].map(([id, path]) => [id, labelById.get(path[0]!)!])) };
};

describe("the order key", () => {
  it.each([
    ["numbers", [["a", 3], ["b", 10], ["c", 2], ["d", 10], ["e", 7]]],
    ["text", [["a", "draft"], ["b", "final"], ["c", "alpha"], ["d", "final"]]],
    [
      "dates by week",
      [["a", "2026-03-02"], ["b", "2026-03-11"], ["c", "2026-03-04T09:12"], ["d", "2026-03-24"], ["e", "2026-03-30T23:59:59Z"]],
      "week",
    ],
    ["dates by month", [["a", "2026-01-31"], ["b", "2026-03-11"], ["c", "2026-03-04"], ["d", "2026-02-24"]], "month"],
    ["dates, finest unit that fits", [["a", "2026-01-31"], ["b", "2026-03-11"], ["c", "2026-03-04"]]],
  ] as Array<[string, Array<[string, unknown]>, ("week" | "month")?]>)("puts every node in the Block that first shows it: %s", (_name, values, unit) => {
    const data = input(values);
    const { labels } = groupLabels(data, keyOf(unit));
    expect(labels).toEqual(firstShown(data, unit));
    expect(labels.size).toBe(values.length);
  });

  it("lists the steps in order, one hue from light to dark, with no 'other' however small", () => {
    const { groups } = groupLabels(input([["a", 1], ["b", 2], ["c", 3], ["d", 3]]), keyOf());
    expect(groups.map((group) => [group.label, group.memberCount, group.other, group.character])).toEqual([
      ["v 1", 1, false, "category"],
      ["v 2", 1, false, "category"],
      ["v 3", 2, false, "category"],
    ]);
    expect(groups.map((group) => group.tone)).toEqual([
      { ramp: "one-hue", at: 0 },
      { ramp: "one-hue", at: 0.5 },
      { ramp: "one-hue", at: 1 },
    ]);
  });

  it("sorts numbers as numbers: 9 before 10", () => {
    const { groups } = groupLabels(input([["a", 10], ["b", 9], ["c", 100]]), keyOf());
    expect(groups.map((group) => group.label)).toEqual(["v 9", "v 10", "v 100"]);
  });

  it("puts a node with no value in a neutral 'no value' Group, last", () => {
    const { groups, labels } = groupLabels(input([["a", 5], ["b", undefined], ["c", 1]]), keyOf());
    expect(groups.map((group) => group.label)).toEqual(["v 1", "v 5", NO_VALUE_LABEL]);
    expect(groups.at(-1)!.tone).toEqual({ ramp: "neutral" });
    expect(labels.get("b")).toBe(NO_VALUE_LABEL);
  });

  it("names dated steps like the Timeline does and takes a fixed unit", () => {
    const data = input([["a", "2026-01-05"], ["b", "2026-01-20"], ["c", "2026-03-02"]]);
    expect(groupLabels(data, keyOf("month")).groups.map((group) => group.label)).toEqual(["Jan 2026", "Mar 2026"]);
    expect(groupLabels(data, keyOf("week")).groups.map((group) => group.label)).toEqual([
      "week of 5 Jan",
      "week of 19 Jan",
      "week of 2 Mar",
    ]);
  });

  it("works its steps out on read: a node with a later date lands in a new last Group", () => {
    const before = input([["a", "2026-01-05"], ["b", "2026-02-10"]]);
    const first = computeGroupingMembership(before, [keyOf("month")]);
    const after = input([["a", "2026-01-05"], ["b", "2026-02-10"], ["c", "2026-05-01"]]);
    const second = computeGroupingMembership(after, [keyOf("month")]);
    expect(second.groups.map((group) => group.label)).toEqual(["Jan 2026", "Feb 2026", "May 2026"]);
    expect(second.groups.slice(0, 2).map((group) => group.id)).toEqual(first.groups.map((group) => group.id));
    expect(second.membership.get("c")).toEqual([second.groups[2]!.id]);
  });

  it("buckets past the step cap and keeps every node in a step", () => {
    const data = input(Array.from({ length: 40 }, (_, index) => [`n${index}`, index] as [string, unknown]));
    const { groups, labels } = groupLabels(data, keyOf());
    expect(groups).toHaveLength(MAX_ORDER_STEPS);
    expect(labels).toEqual(firstShown(data));
    expect(groups[0]!.label).toMatch(/^v up to /);
  });

  it("applies to the nodes in scope and nests the next key inside each step", () => {
    const data: GroupingGraphInput = {
      nodes: [
        { id: "a", properties: { v: 1, c: "x" } },
        { id: "b", properties: { v: 1, c: "y" } },
        { id: "c", properties: { v: 2, c: "x" } },
        { id: "out", properties: { v: 99 } },
      ],
      links: [],
    };
    const result = computeGroupingMembership(data, [keyOf(), { kind: "field", field: "c" }], {
      scope: new Set(["a", "b", "c"]),
      minGroupSize: 1,
    });
    expect(result.groups.filter((group) => group.level === 0).map((group) => group.label)).toEqual(["v 1", "v 2"]);
    expect(result.membership.has("out")).toBe(false);
    expect(result.membership.get("a")!).toHaveLength(2);
  });
});
