import { afterEach, describe, expect, it } from "vitest";

import { EMPTY_FOLD_PLAN, type FoldHub, type FoldPlan } from "./foldPlan";
import { FOLD_TUG_MAX_NODES, releaseOpenedGroups, releasedMembers } from "./foldRelease";

import { clearLocalizedTugsForTest, getActiveLocalizedTugs } from "@/features/scene/derivation/attractTugLowering";

/**
 * Opening a Group (ticket semantra/supernodes/045): its members and their links come back around
 * the hub, with the same expand tug `expandNode` gives a leaf fold's neighbours.
 */

const plan = (hubOf: Record<string, string>, hubs: string[] = Object.values(hubOf)): FoldPlan => ({
  ...EMPTY_FOLD_PLAN,
  hubs: new Map(hubs.map((hub): [string, FoldHub] => [hub, { hub, groupId: `g:${hub}`, label: hub, rung: 1, members: [hub] }])),
  hubOf: new Map(Object.entries(hubOf)),
});

afterEach(() => clearLocalizedTugsForTest());

describe("releasedMembers: who comes back when a plan opens", () => {
  it("is the members that were hidden behind a hub and are shown now, by the hub they were behind", () => {
    const before = plan({ a1: "a2", a3: "a2", b2: "b1" });
    const after = plan({ b2: "b1" });
    expect(releasedMembers(before, after)).toEqual([{ hub: "a2", nodeIds: ["a1", "a3"] }]);
  });

  it("is nothing for a press that folds more, or the same", () => {
    const before = plan({ a1: "a2" });
    expect(releasedMembers(before, plan({ a1: "a2", b2: "b1" }))).toEqual([]);
    expect(releasedMembers(before, before)).toEqual([]);
    expect(releasedMembers(EMPTY_FOLD_PLAN, before)).toEqual([]);
  });

  it("releases the hub a bigger Group hid, not the member that is still hidden, now behind that hub", () => {
    // Opening the big Group: m stays hidden, now behind h2, which was hidden behind h3 and shows now.
    const before = plan({ m: "h3", h2: "h3" }, ["h3"]);
    const after = plan({ m: "h2" }, ["h2"]);
    expect(releasedMembers(before, after)).toEqual([{ hub: "h3", nodeIds: ["h2"] }]);
  });

  it("is nothing for members whose hub is hidden now: the Group folded into a bigger one", () => {
    const before = plan({ a1: "a2" });
    const after = plan({ a1: "z", a2: "z" });
    expect(releasedMembers(before, after)).toEqual([]);
  });

  it("leaves out what other Queries hide: such a node is no member that comes back and no hub to gather them round", () => {
    const before = plan({ a1: "a2", a3: "a2", a4: "a2" });
    const after = plan({});
    expect(releasedMembers(before, after, new Set(["a3"]))).toEqual([{ hub: "a2", nodeIds: ["a1", "a4"] }]);
    expect(releasedMembers(before, after, new Set(["a2"]))).toEqual([]);
  });

  it("is the same whatever order the plans were built in", () => {
    const before = plan({ b3: "b1", a3: "a2", a1: "a2", b2: "b1" });
    const after = plan({});
    expect(releasedMembers(before, after)).toEqual([
      { hub: "a2", nodeIds: ["a1", "a3"] },
      { hub: "b1", nodeIds: ["b2", "b3"] },
    ]);
  });
});

describe("releaseOpenedGroups: the expand tug", () => {
  it("tugs each opened Group's members out around its hub, as expandNode does for a leaf fold", () => {
    releaseOpenedGroups(plan({ a1: "a2", a3: "a2", b2: "b1" }), plan({}));
    const tugs = getActiveLocalizedTugs();
    expect(tugs.map((tug) => [tug.targetNodeId, [...tug.nodeIds]])).toEqual([
      ["a2", ["a1", "a3"]],
      ["b1", ["b2"]],
    ]);
    for (const tug of tugs) {
      expect(tug).toMatchObject({ direction: "out", durationMs: 320, strength01: 0.72, damping01: 0.55, radius01: 0.35 });
      expect(tug.id.startsWith("fold-open:")).toBe(true);
    }
  });

  it("names no node another Query hides: the tug would un-hide it", () => {
    releaseOpenedGroups(plan({ a1: "a2", a3: "a2" }), plan({}), new Set(["a2"]));
    expect(getActiveLocalizedTugs()).toEqual([]);
  });

  it("does nothing for a press that folds, and nothing without a plan before it", () => {
    releaseOpenedGroups(plan({}), plan({ a1: "a2" }));
    releaseOpenedGroups(EMPTY_FOLD_PLAN, plan({ a1: "a2" }));
    expect(getActiveLocalizedTugs()).toEqual([]);
  });

  it("lets a very large release come back on its own: tugging thousands of nodes out of a ring does not look like coming back", () => {
    const many = Object.fromEntries(Array.from({ length: FOLD_TUG_MAX_NODES + 1 }, (_unused, at) => [`m${at}`, "hub"]));
    releaseOpenedGroups(plan(many), plan({}));
    expect(getActiveLocalizedTugs()).toEqual([]);
    const fits = Object.fromEntries(Array.from({ length: FOLD_TUG_MAX_NODES }, (_unused, at) => [`m${at}`, "hub"]));
    releaseOpenedGroups(plan(fits), plan({}));
    expect(getActiveLocalizedTugs()).toHaveLength(1);
  });
});
