import { describe, expect, it } from "vitest";

import { computeGroupingMembership, NO_VALUE_LABEL } from "./groupingMembership";

import type { GroupingKey } from "@/entities/query/model/grouping";
/** Six files; `f` was never read, and has no size. */
const input = {
  nodes: ["a", "b", "c", "d", "e", "f"].map((id, index) => ({
    id,
    label: `${id}.ts`,
    properties: id === "f" ? {} : { size: [10, 20, 30, 40, 100][index] },
  })),
  links: [],
};

describe("a field's number in Bands (#211)", () => {
  const size: GroupingKey = { kind: "number", number: { of: "field", field: "size" } };

  it("splits the field's minimum to maximum, and a node with no value sits in its own Group, last", () => {
    const result = computeGroupingMembership(input, [size]);
    expect(result.groups.map((group) => [group.label, group.memberCount, group.tone])).toEqual([
      // Every size is a whole number: each Band is named by the whole values in it (#216 review).
      ["10 to 32", 3, { ramp: "one-hue", at: 0.125 }],
      ["33 to 54", 1, { ramp: "one-hue", at: 0.375 }],
      ["78 to 100", 1, { ramp: "one-hue", at: 0.875 }],
      [NO_VALUE_LABEL, 1, { ramp: "neutral" }],
    ]);
    expect(result.membership.get("f")).toEqual(["number:size=none"]);
  });

  it("takes its minimum to maximum from the nodes in scope only", () => {
    const scoped = computeGroupingMembership(input, [size], { scope: new Set(["a", "b", "c"]) });
    // 10, 20 and 30: the Band from 15 to 20 is empty and makes no Group.
    expect(scoped.groups.map((group) => group.label)).toEqual(["10 to 14", "20 to 24", "25 to 30"]);
  });

  it("refuses a count of Bands outside 2 to 10", () => {
    for (const count of [1, 11, 2.5]) {
      const refused = computeGroupingMembership(input, [{ ...size, bands: { count } }]);
      expect(refused.unavailable).toBe("A number splits into 2 to 10 Bands.");
    }
  });
});
