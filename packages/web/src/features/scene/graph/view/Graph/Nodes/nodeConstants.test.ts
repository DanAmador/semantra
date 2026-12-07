import { describe, expect, it } from "vitest";

import { DEFAULT_NODE_STYLES, NODE_GEOMETRY_RADIUS, NODE_HOVER_TARGET_RADIUS } from "./nodeConstants";
import { computeDegreeScale } from "./runtime/computeDegreeScale";

describe("node size (#131)", () => {
  it("draws dots a quarter bigger than the paper look's 0.9, so the smallest ones still read", () => {
    expect(NODE_GEOMETRY_RADIUS).toBeCloseTo(0.9 * 1.25, 5);
    // A leaf (one link) is now about 3.1 world units across its radius.
    expect(NODE_GEOMETRY_RADIUS * computeDegreeScale(1)).toBeCloseTo(3.09, 2);
  });

  it("still scales by importance: a hub stays well above a leaf", () => {
    expect(computeDegreeScale(64) / computeDegreeScale(1)).toBeGreaterThan(2);
  });

  it("keeps the hover and click target the same size, and bigger than the dot", () => {
    expect(NODE_HOVER_TARGET_RADIUS).toBe(4);
    expect(NODE_HOVER_TARGET_RADIUS).toBeGreaterThan(NODE_GEOMETRY_RADIUS);
  });

  it("hover and selection lift the dot with a slight scale", () => {
    expect(DEFAULT_NODE_STYLES.hovered.sizeMultiplier).toBeGreaterThan(1);
    expect(DEFAULT_NODE_STYLES.active.sizeMultiplier).toBeGreaterThan(1);
  });

  it("rings only the selected node: its emphasis reaches the signal ring, a neighbour's never does (quiet-scene 138)", () => {
    const ring = DEFAULT_NODE_STYLES.hovered.emissive ?? 0;
    expect(DEFAULT_NODE_STYLES.active.emissive).toBeGreaterThan(ring);
    // A neighbour keeps its own state and colour: default, or lit at most to a preview.
    expect(DEFAULT_NODE_STYLES.default.emissive).toBe(0);
    expect(DEFAULT_NODE_STYLES.previewed.emissive).toBeLessThan(ring);
    // The rest fades (dimmed), the way a path fades it.
    expect(DEFAULT_NODE_STYLES.dimmed.opacity).toBeLessThan(DEFAULT_NODE_STYLES.default.opacity);
  });
});
