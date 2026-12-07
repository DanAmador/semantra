import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { edgeEndsOf, foldLinkById } from "./foldLinkHover";
import { EMPTY_FOLD_PLAN, foldLinkId, type FoldLinkPlan, type FoldPlan } from "./foldPlan";
import { publishFoldPlan } from "./foldPlanStore";

import { useGraphStore } from "@/entities/brain/store";

const brain = () => useGraphStore.getState().brain;

const planLink: FoldLinkPlan = {
  id: foldLinkId("a", "b"),
  source: "b",
  target: "a",
  type: "folded",
  fold: true,
  count: 4,
  forward: 3,
  reverse: 1,
  bidirectional: true,
  weight: 4,
  types: { calls: 4 },
  edgeKeys: ["e1", "e2", "e3", "e4"],
};
const plan: FoldPlan = { ...EMPTY_FOLD_PLAN, links: [planLink] };

beforeEach(() => {
  brain().mutate.addNode("a", { id: "a", label: "A", active: true });
  brain().mutate.addNode("b", { id: "b", label: "B", active: true });
  brain().mutate.addEdge("real", "a", "b", { id: "real", source: "a", target: "b", type: "calls", active: true });
});

afterEach(() => {
  publishFoldPlan(brain(), EMPTY_FOLD_PLAN);
  brain().mutate.clear();
});

describe("foldLinkById and edgeEndsOf", () => {
  it("find a fold link in the plan the derivation published, and no other link", () => {
    publishFoldPlan(brain(), plan);
    expect(foldLinkById(brain(), planLink.id)).toBe(planLink);
    expect(foldLinkById(brain(), "real")).toBeNull();
    expect(foldLinkById(brain(), foldLinkId("x", "y"))).toBeNull();
  });

  it("answer a fold link's ends from the plan, the way its source links run, and a brain link's from the brain", () => {
    publishFoldPlan(brain(), plan);
    expect(edgeEndsOf(brain(), planLink.id)).toEqual(["b", "a"]);
    expect(edgeEndsOf(brain(), "real")).toEqual(["a", "b"]);
  });

  it("answer nothing for a link that is gone: a hover can outlive the plan by a frame", () => {
    expect(edgeEndsOf(brain(), planLink.id)).toBeNull();
    expect(edgeEndsOf(brain(), "missing")).toBeNull();
  });
});
