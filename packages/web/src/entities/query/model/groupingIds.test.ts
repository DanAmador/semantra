import { describe, expect, it } from "vitest";

import { LIVE_GROUPING_ID, isGroupEffectId, isLiveGrouping, newGroupingId } from "./groupingIds";

import { groupEffectQueryId } from "@/entities/query/command/groupEffects";

describe("Grouping ids", () => {
  it("takes every id the effects are written under for a Group effect's", () => {
    expect(isGroupEffectId(groupEffectQueryId("hide", "grouping:a", "g"))).toBe(true);
    expect(isGroupEffectId(groupEffectQueryId("highlight", "grouping:a", "g"))).toBe(true);
  });

  it("does not take the fold or a plain query for a Group effect", () => {
    expect(isGroupEffectId("group-fold:grouping:a")).toBe(false);
    expect(isGroupEffectId("grouping:a")).toBe(false);
  });

  it("mints distinct Grouping ids, none of them the live one", () => {
    const a = newGroupingId();
    expect(a.startsWith("grouping:")).toBe(true);
    expect(a).not.toBe(newGroupingId());
    expect(isLiveGrouping({ id: a })).toBe(false);
    expect(isLiveGrouping({ id: LIVE_GROUPING_ID })).toBe(true);
  });
});
