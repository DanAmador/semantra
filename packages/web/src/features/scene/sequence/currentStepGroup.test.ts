// The current step's Group (ticket 128): named by the Block's label while the outlined Group by
// is that Timeline's steps, null once it is not.
import { describe, expect, it } from "vitest";

import { currentStepGroup } from "./currentStepGroup";

import { byKind } from "@/entities/query/model/derivedQuery";
import type { GroupingSpec } from "@/entities/query/model/grouping";
import type { QuerySequence } from "@/entities/query/model/querySequence";

const timeline: QuerySequence = {
  id: "order-by:t",
  title: "By created",
  order: { orderBy: "created" },
  blocks: ["created 1", "created 2", "created 3"].map((label, index) => ({ id: `t:${index}`, label, enables: [`h${index}`] })),
};

const groups = [
  { id: "order:created=1", label: "created 1", level: 0 },
  { id: "order:created=1|field:community=a", label: "created 2", level: 1 },
  { id: "order:created=2", label: "created 2", level: 0 },
  { id: "order:created=3", label: "created 3", level: 0 },
];
const outlineOf = (spec: GroupingSpec) => ({ spec, groups });
const divided = outlineOf({ keys: [{ kind: "order", field: "created" }, { kind: "algorithm", algorithm: "louvain" }] });

describe("currentStepGroup", () => {
  it("names the top-level Group whose label is the current Block's", () => {
    expect(currentStepGroup(timeline, 0, divided)).toBe("order:created=1");
    expect(currentStepGroup(timeline, 1, divided)).toBe("order:created=2");
    expect(currentStepGroup(timeline, 2, divided)).toBe("order:created=3");
  });

  it("is null with no step standing, no Timeline or no outline", () => {
    expect(currentStepGroup(timeline, null, divided)).toBeNull();
    expect(currentStepGroup(timeline, 7, divided)).toBeNull();
    expect(currentStepGroup(undefined, 0, divided)).toBeNull();
    expect(currentStepGroup(timeline, 0, undefined)).toBeNull();
  });

  it("is null once the Group by is no longer this Timeline's steps", () => {
    expect(currentStepGroup(timeline, 0, outlineOf({ keys: [{ kind: "algorithm", algorithm: "louvain" }] }))).toBeNull();
    expect(currentStepGroup(timeline, 0, outlineOf({ keys: [{ kind: "algorithm", algorithm: "louvain" }, { kind: "order", field: "created" }] }))).toBeNull();
    expect(currentStepGroup(timeline, 0, outlineOf({ keys: [{ kind: "order", field: "modified" }] }))).toBeNull();
    expect(currentStepGroup(timeline, 0, outlineOf({ keys: [{ kind: "order", field: "created", unit: "month" }] }))).toBeNull();
  });

  it("is null for a manual Timeline, and for a scoped one whose scope the Group by does not share", () => {
    const { order: _order, ...manual } = timeline;
    expect(currentStepGroup(manual, 0, divided)).toBeNull();
    const scoped = { ...timeline, order: { orderBy: "created", scope: byKind("note") } };
    expect(currentStepGroup(scoped, 0, divided)).toBeNull();
    expect(currentStepGroup(scoped, 0, outlineOf({ keys: [{ kind: "order", field: "created" }], scope: byKind("note") }))).toBe("order:created=1");
  });
});
