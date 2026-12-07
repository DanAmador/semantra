import { describe, expect, it } from "vitest";

import { computeNodeStatsFromPositions } from "./useNodeStatsFrame";

describe("computeNodeStatsFromPositions", () => {
  it("computes centroid from packed vec4 positions", () => {
    const positions = new Float32Array([
      0, 0, 0, 1,
      2, 4, 6, 1,
    ]);

    const result = computeNodeStatsFromPositions(positions, 2);

    expect(result?.centroid.x).toBeCloseTo(1);
    expect(result?.centroid.y).toBeCloseTo(2);
    expect(result?.centroid.z).toBeCloseTo(3);
  });

  it("computes bounding center and radius", () => {
    const positions = new Float32Array([
      -5, 0, 0, 1,
      5, 0, 0, 1,
    ]);

    const result = computeNodeStatsFromPositions(positions, 2);

    expect(result?.center.x).toBeCloseTo(0);
    expect(result?.radius).toBeCloseTo(5);
  });

  it("returns null for empty buffers", () => {
    expect(computeNodeStatsFromPositions(new Float32Array(), 0)).toBeNull();
  });
});
