import { describe, expect, it } from "vitest";

import {
  movePick,
  turnHeading,
  walkChoices,
  walkHintText,
  walkTrailText,
  type ScreenPoint,
  type WalkEdge,
} from "./arrowWalk";

// The anchor `a` at the origin. Out: a -> left, a -> right, a -> top (a plain link and a second one
// to `right`). In: below -> a, far -> a. Screen y grows upward (NDC).
const screens: Record<string, ScreenPoint> = {
  a: { x: 0, y: 0 },
  left: { x: -4, y: 1 },
  right: { x: 5, y: 1 },
  top: { x: 1, y: 6 },
  below: { x: 0, y: -3 },
  far: { x: -6, y: -1 },
};
const screenOf = (id: string): ScreenPoint | null => screens[id] ?? null;

const edge = (key: string, source: string, target: string, relation = "links_to"): WalkEdge => ({ key, source, target, relation });

const edges: WalkEdge[] = [
  edge("a-right", "a", "right"),
  edge("a-top", "a", "top"),
  edge("a-left", "a", "left"),
  edge("a-right-2", "a", "right", "embeds"),
  edge("below-a", "below", "a"),
  edge("far-a", "far", "a"),
  edge("x-y", "x", "y"),
  edge("loop", "a", "a"),
];

describe("walkChoices: the neighbours along the heading", () => {
  it("forward: the outgoing links' targets, once each, left to right on screen", () => {
    const choices = walkChoices("a", "forward", edges, screenOf);
    expect(choices.ids).toEqual(["left", "top", "right"]);
    expect(choices.edgeKeys).toEqual(["a-left", "a-top", "a-right"]);
  });

  it("back: the incoming links' sources", () => {
    expect(walkChoices("a", "back", edges, screenOf).ids).toEqual(["far", "below"]);
  });

  it("picks the choice nearest straight up on screen when the node has no up link", () => {
    const choices = walkChoices("a", "forward", edges, screenOf);
    expect(choices.ids[choices.pick]).toBe("top");
    const back = walkChoices("a", "back", edges, screenOf);
    // Both sit below: the one least far from straight up.
    expect(back.ids[back.pick]).toBe("far");
  });

  it("picks the up link's target first, and emphasises the up link to it", () => {
    const withUp = [...edges, edge("a-up-right", "a", "right", "up")];
    const choices = walkChoices("a", "forward", withUp, screenOf);
    expect(choices.ids[choices.pick]).toBe("right");
    expect(choices.edgeKeys[choices.pick]).toBe("a-up-right");
  });

  it("keeps a pick that is still a choice", () => {
    const choices = walkChoices("a", "forward", edges, screenOf, "left");
    expect(choices.ids[choices.pick]).toBe("left");
    expect(walkChoices("a", "forward", edges, screenOf, "gone").pick).toBe(1);
  });

  it("puts a node with no position after the placed ones", () => {
    const choices = walkChoices("a", "forward", [...edges, edge("a-hidden", "a", "hidden")], screenOf);
    expect(choices.ids).toEqual(["left", "top", "right", "hidden"]);
  });

  it("has no choices and no pick at a node with no links that way", () => {
    expect(walkChoices("x", "back", edges, screenOf)).toEqual({ ids: [], edgeKeys: [], pick: -1 });
    expect(walkChoices("left", "forward", edges, screenOf).pick).toBe(-1);
  });
});

describe("movePick and turnHeading", () => {
  it("Left and Right move the pick, wrapping at the ends", () => {
    const choices = { ids: ["l", "m", "r"], edgeKeys: ["1", "2", "3"], pick: 0 };
    expect(movePick(choices, 1)).toBe(1);
    expect(movePick(choices, -1)).toBe(2);
    expect(movePick({ ...choices, pick: 2 }, 1)).toBe(0);
    expect(movePick({ ids: [], edgeKeys: [], pick: -1 }, 1)).toBe(-1);
  });

  it("Down turns forward to back and back to forward", () => {
    expect(turnHeading("forward")).toBe("back");
    expect(turnHeading("back")).toBe("forward");
  });
});

describe("walkHintText", () => {
  const near = { depth: 1, hidden: false };

  it("names the heading, the pick, where Up goes and how far ahead the walk shows", () => {
    expect(walkHintText("forward", 1, 5, "Parent note", near)).toBe("Forward · 2 of 5 · up: Parent note · reach 1");
    expect(walkHintText("back", 0, 1, "Child", { depth: 3, hidden: false })).toBe("Back · 1 of 1 · up: Child · reach 3");
  });

  it("says how to turn when there are no choices", () => {
    expect(walkHintText("forward", -1, 0, null, near)).toBe("No links forward, Down to turn back · reach 1");
    expect(walkHintText("back", -1, 0, null, near)).toBe("No links back, Down to turn forward · reach 1");
  });

  it("says Hidden while the rest is hidden", () => {
    expect(walkHintText("forward", 0, 2, "X", { depth: 2, hidden: true })).toBe("Forward · 1 of 2 · up: X · reach 2 · Hidden");
  });
});

describe("walkTrailText", () => {
  it("is empty before the first step, then a breadcrumb of the notes passed", () => {
    expect(walkTrailText([])).toBe("");
    expect(walkTrailText(["Home"])).toBe("");
    expect(walkTrailText(["Home", "Projects", "Semantra"])).toBe("Home → Projects → Semantra");
  });

  it("names the last four, after a leading ellipsis", () => {
    expect(walkTrailText(["A", "B", "C", "D", "E"])).toBe("… → B → C → D → E");
  });
});
