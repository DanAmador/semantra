import { describe, expect, it } from "vitest";

import { EdgeState } from "../Edges/edgeConstants";

import {
  deriveEdgeVisualState,
  deriveNodeVisualState,
  mergeInteractionFlags,
  NODE_INTERACTION_FLAG_KEYS,
  type NodeInteractionFlags,
} from "./visualStateReducer";

describe("deriveNodeVisualState", () => {
  it("defaults to 'default' when no flags are set", () => {
    expect(deriveNodeVisualState({})).toBe("default");
  });

  it("applies precedence hidden > active > hovered > previewed > dimmed", () => {
    expect(
      deriveNodeVisualState({
        isHidden: true,
        isActive: true,
        isHovered: true,
        isPreviewed: true,
        isDimmed: true,
      }),
    ).toBe("hidden");
    expect(
      deriveNodeVisualState({ isActive: true, isHovered: true }),
    ).toBe("active");
    expect(
      deriveNodeVisualState({ isHovered: true, isPreviewed: true }),
    ).toBe("hovered");
    expect(deriveNodeVisualState({ isPreviewed: true, isDimmed: true })).toBe(
      "previewed",
    );
    expect(deriveNodeVisualState({ isDimmed: true })).toBe("dimmed");
  });

  it("collapses isHighlighted and isPreviewed to the same 'previewed' state", () => {
    expect(deriveNodeVisualState({ isHighlighted: true })).toBe("previewed");
    expect(deriveNodeVisualState({ isPreviewed: true })).toBe("previewed");
  });

  it("treats only strict true as active (false/undefined ignored)", () => {
    expect(
      deriveNodeVisualState({ isHidden: false, isActive: false }),
    ).toBe("default");
  });
});

describe("mergeInteractionFlags", () => {
  const allFalse = (): NodeInteractionFlags => ({
    isHidden: false,
    isActive: false,
    isHovered: false,
    isPreviewed: false,
    isHighlighted: false,
    isDimmed: false,
    isPathStop: false,
  });

  it("returns a fully-defaulted set on first sight (prev undefined), even for an empty patch", () => {
    const merged = mergeInteractionFlags<NodeInteractionFlags>(
      NODE_INTERACTION_FLAG_KEYS,
      undefined,
      {},
    );
    expect(merged).toEqual(allFalse());
  });

  it("returns null (no-op) when the patch changes nothing", () => {
    const prev = allFalse();
    expect(
      mergeInteractionFlags<NodeInteractionFlags>(
        NODE_INTERACTION_FLAG_KEYS,
        prev,
        { isHovered: false },
      ),
    ).toBeNull();
  });

  it("merges only changed fields and leaves the rest untouched", () => {
    const prev = { ...allFalse(), isHovered: true };
    const merged = mergeInteractionFlags<NodeInteractionFlags>(
      NODE_INTERACTION_FLAG_KEYS,
      prev,
      { isActive: true },
    );
    expect(merged).toEqual({ ...allFalse(), isHovered: true, isActive: true });
  });

  it("treats absent patch fields as 'keep previous'", () => {
    const prev = { ...allFalse(), isDimmed: true };
    const merged = mergeInteractionFlags<NodeInteractionFlags>(
      NODE_INTERACTION_FLAG_KEYS,
      prev,
      { isHovered: true },
    );
    expect(merged?.isDimmed).toBe(true);
    expect(merged?.isHovered).toBe(true);
  });

  it("does not mutate the previous flag object", () => {
    const prev = allFalse();
    mergeInteractionFlags<NodeInteractionFlags>(NODE_INTERACTION_FLAG_KEYS, prev, {
      isActive: true,
    });
    expect(prev.isActive).toBe(false);
  });
});

describe("deriveEdgeVisualState", () => {
  it("defaults to DEFAULT when no flags are set", () => {
    expect(deriveEdgeVisualState({})).toBe(EdgeState.DEFAULT);
  });

  it("applies precedence hidden > active > hovered > previewed > dimmed", () => {
    expect(
      deriveEdgeVisualState({
        isHidden: true,
        isActive: true,
        isHovered: true,
        isPreviewed: true,
        isHighlighted: true,
        isDimmed: true,
      }),
    ).toBe(EdgeState.HIDDEN);
    expect(
      deriveEdgeVisualState({ isActive: true, isHovered: true }),
    ).toBe(EdgeState.ACTIVE);
    expect(deriveEdgeVisualState({ isHovered: true, isPreviewed: true })).toBe(
      EdgeState.HOVERED,
    );
    expect(deriveEdgeVisualState({ isPreviewed: true, isDimmed: true })).toBe(
      EdgeState.PREVIEWED,
    );
    expect(deriveEdgeVisualState({ isHighlighted: true })).toBe(
      EdgeState.PREVIEWED,
    );
    expect(deriveEdgeVisualState({ isDimmed: true })).toBe(EdgeState.DIMMED);
  });

  it("draws a route link as a path: hidden > hovered > path > active > previewed > dimmed (#231)", () => {
    expect(deriveEdgeVisualState({ isPath: true })).toBe(EdgeState.PATH);
    expect(deriveEdgeVisualState({ isPath: true, isHidden: true })).toBe(EdgeState.HIDDEN);
    expect(deriveEdgeVisualState({ isPath: true, isHovered: true })).toBe(EdgeState.HOVERED);
    // A selected route link stays in the path look, so a route never looks broken at a selection.
    expect(deriveEdgeVisualState({ isPath: true, isActive: true })).toBe(EdgeState.PATH);
    expect(deriveEdgeVisualState({ isPath: true, isActive: true, isHovered: true })).toBe(EdgeState.HOVERED);
    expect(
      deriveEdgeVisualState({ isPath: true, isPreviewed: true, isHighlighted: true, isDimmed: true }),
    ).toBe(EdgeState.PATH);
  });

  it("keeps active above hovered off a route", () => {
    expect(deriveEdgeVisualState({ isPath: false, isActive: true, isHovered: true })).toBe(EdgeState.ACTIVE);
  });
});
