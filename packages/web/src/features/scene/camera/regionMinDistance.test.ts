import { describe, expect, it } from "vitest";

import {
  MIN_CLOSE_DISTANCE,
  REGION_MIN_DISTANCE_FACTOR,
  minDistanceForRegionRadius,
} from "./regionMinDistance";

describe("minDistanceForRegionRadius", () => {
  it("scales proportionately with the region's own radius", () => {
    expect(minDistanceForRegionRadius(100)).toBe(100 * REGION_MIN_DISTANCE_FACTOR);
    expect(minDistanceForRegionRadius(1000)).toBe(1000 * REGION_MIN_DISTANCE_FACTOR);
  });

  it("larger regions get a larger minDistance than smaller ones (can't be over-zoomed past a flat floor)", () => {
    expect(minDistanceForRegionRadius(1000)).toBeGreaterThan(minDistanceForRegionRadius(100));
  });

  it("floors at MIN_CLOSE_DISTANCE for a tiny or zero radius", () => {
    expect(minDistanceForRegionRadius(0)).toBe(MIN_CLOSE_DISTANCE);
    expect(minDistanceForRegionRadius(1)).toBe(MIN_CLOSE_DISTANCE);
  });
});
