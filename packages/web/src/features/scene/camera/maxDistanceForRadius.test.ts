import { describe, expect, it } from "vitest";

import { maxDistanceForRadius } from "./maxDistanceForRadius";

describe("maxDistanceForRadius", () => {
  it("returns the floor for a zero radius (empty/tiny scene)", () => {
    expect(maxDistanceForRadius(0)).toBe(400);
  });

  it("returns the floor while 6x the radius is still under it", () => {
    // 6 * 50 = 300, under the 400 floor.
    expect(maxDistanceForRadius(50)).toBe(400);
  });

  it("returns 6x the radius once that exceeds the floor", () => {
    expect(maxDistanceForRadius(100)).toBe(600);
    expect(maxDistanceForRadius(1000)).toBe(6000);
  });

  it("scales linearly with radius above the floor", () => {
    expect(maxDistanceForRadius(2000)).toBe(2 * maxDistanceForRadius(1000));
  });

  it("reaches farther on a portrait canvas, which sees less across", () => {
    expect(maxDistanceForRadius(1000, 0.5)).toBe(12_000);
    // Landscape and square canvases keep the 6.
    expect(maxDistanceForRadius(1000, 1.6)).toBe(6000);
    expect(maxDistanceForRadius(10, 0.5)).toBe(400);
  });
});
