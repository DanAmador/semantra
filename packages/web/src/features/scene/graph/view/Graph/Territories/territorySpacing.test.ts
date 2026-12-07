import { describe, expect, it } from "vitest";

import { estimateTypicalSpacing, screenFlooredSpacing, TERRITORY_MIN_SPACING_PX } from "./territorySpacing";

/** Pack points into the node pool layout: x, y, z, opacity per slot. */
const pool = (points: ReadonlyArray<readonly [number, number, number]>): Float32Array => {
  const data = new Float32Array(points.length * 4);
  points.forEach(([x, y, z], i) => {
    data.set([x, y, z, 1], i * 4);
  });
  return data;
};

const grid = (side: number, spacing: number) => {
  const points: Array<[number, number, number]> = [];
  for (let i = 0; i < side; i += 1) {
    for (let j = 0; j < side; j += 1) points.push([i * spacing, j * spacing, 0]);
  }
  return points;
};

const slots = (count: number) => Array.from({ length: count }, (_, i) => i);

describe("estimateTypicalSpacing: the world-space distance between neighbouring nodes", () => {
  it("is the nearest-neighbour distance on an even grid", () => {
    const points = grid(6, 10);
    expect(estimateTypicalSpacing(pool(points), slots(points.length))).toBeCloseTo(10, 5);
  });

  it("samples large scenes and still finds the spacing", () => {
    const points = grid(60, 7);
    expect(estimateTypicalSpacing(pool(points), slots(points.length))).toBeCloseTo(7, 5);
  });

  it("is not thrown off by a far outlier (a median, not a mean)", () => {
    const points = [...grid(5, 4), [10_000, 10_000, 10_000] as [number, number, number]];
    expect(estimateTypicalSpacing(pool(points), slots(points.length))).toBeCloseTo(4, 5);
  });

  it("only measures the slots it is given", () => {
    const points = [...grid(4, 3), [500, 0, 0] as [number, number, number], [600, 0, 0] as [number, number, number]];
    const onlyFar = [16, 17];
    expect(estimateTypicalSpacing(pool(points), onlyFar)).toBeCloseTo(100, 5);
  });

  it("has no answer for fewer than two nodes, or nodes all in one spot", () => {
    expect(estimateTypicalSpacing(pool([[1, 2, 3]]), [0])).toBeNull();
    expect(estimateTypicalSpacing(pool([]), [])).toBeNull();
    expect(estimateTypicalSpacing(pool([[1, 1, 1], [1, 1, 1]]), [0, 1])).toBeNull();
  });
});

describe("screenFlooredSpacing", () => {
  it("keeps the layout's own spacing while neighbours sit far enough apart on screen", () => {
    // 40 units apart at 0.5 units per pixel: 80 px on screen.
    expect(screenFlooredSpacing(40, 0.5)).toBe(40);
  });

  it("never lets the spacing shrink below the floor on screen, so a zoomed-out big model still shows territories", () => {
    // 40 units apart at 20 units per pixel: 2 px on screen. The floor holds it at 10 px.
    expect(screenFlooredSpacing(40, 20)).toBe(TERRITORY_MIN_SPACING_PX * 20);
  });

  it("ignores a degenerate camera", () => {
    expect(screenFlooredSpacing(40, Number.NaN)).toBe(40);
    expect(screenFlooredSpacing(40, 0)).toBe(40);
  });
});
