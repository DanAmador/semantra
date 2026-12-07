import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { foldHubLabelOf, foldHubText, foldNodeName } from "./foldHubLabel";
import { EMPTY_FOLD_PLAN, type FoldHub, type FoldPlan } from "./foldPlan";
import { publishFoldPlan } from "./foldPlanStore";

import { useGraphStore } from "@/entities/brain/store";

const brain = () => useGraphStore.getState().brain;

const hub: FoldHub = { hub: "h", groupId: "louvain:h", label: "Around parse.ts", rung: 1, members: ["h", "m1", "m2", "m3"] };
const plan: FoldPlan = { ...EMPTY_FOLD_PLAN, hubs: new Map([["h", hub]]) };

beforeEach(() => {
  brain().mutate.addNode("h", { id: "h", label: "parse.ts", active: true });
  brain().mutate.addNode("loose", { id: "loose", label: "main.ts", active: true });
  brain().mutate.addNode("bare", { id: "bare", label: "", active: true });
  publishFoldPlan(brain(), plan);
});

afterEach(() => {
  publishFoldPlan(brain(), EMPTY_FOLD_PLAN);
  brain().mutate.clear();
});

describe("a folded hub's label", () => {
  it("reads its Group's name and how many nodes it holds", () => {
    expect(foldHubText(hub)).toBe("Around parse.ts · 4");
    expect(foldHubLabelOf(brain(), "h")).toBe("Around parse.ts · 4");
  });

  it("is none for a node that is no hub, and none once the fold is gone", () => {
    expect(foldHubLabelOf(brain(), "loose")).toBeNull();
    publishFoldPlan(brain(), EMPTY_FOLD_PLAN);
    expect(foldHubLabelOf(brain(), "h")).toBeNull();
  });

  it("writes no em dash", () => {
    expect(foldHubText(hub)).not.toContain("\u2014");
  });
});

describe("foldNodeName", () => {
  it("calls a hub by its Group's name, without the count, and any other node by its label, else its id", () => {
    expect(foldNodeName(brain(), "h")).toBe("Around parse.ts");
    expect(foldNodeName(brain(), "loose")).toBe("main.ts");
    expect(foldNodeName(brain(), "bare")).toBe("bare");
    expect(foldNodeName(brain(), "gone")).toBe("gone");
  });
});
