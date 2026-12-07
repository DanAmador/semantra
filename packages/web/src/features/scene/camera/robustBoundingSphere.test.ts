import { Vector3 } from "three";
import { describe, expect, it } from "vitest";

import {
  ROBUST_RADIUS_NODE_THRESHOLD,
  nearestRankPercentile,
  robustBoundingSphere,
} from "./robustBoundingSphere";

/** `count` points evenly spaced on a circle of `radius` in the xy-plane,
 * centered on the origin — their centroid is (0, 0, 0) exactly, and every
 * point sits at exactly `radius` from it, so a percentile computed over them
 * is unambiguous. */
const ringOfPoints = (count: number, radius: number) =>
  Array.from({ length: count }, (_, i) => {
    const angle = (2 * Math.PI * i) / count;
    return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius, z: 0 };
  });

describe("nearestRankPercentile", () => {
  it("is the Nth smallest value by nearest-rank (not interpolated)", () => {
    expect(nearestRankPercentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95)).toBe(10);
    expect(nearestRankPercentile([5, 1, 3, 2, 4], 0.5)).toBe(3);
  });
});

describe("robustBoundingSphere", () => {
  it("returns null for no points", () => {
    expect(robustBoundingSphere([])).toBeNull();
  });

  it("below the node threshold, includes every point (full sphere) — a small selection still shows all of it", () => {
    const core = ringOfPoints(10, 50);
    const outlier = { x: 5000, y: 0, z: 0 };
    const points = [...core, outlier];
    expect(points.length).toBeLessThan(ROBUST_RADIUS_NODE_THRESHOLD);

    const sphere = robustBoundingSphere(points);

    expect(sphere).not.toBeNull();
    const outlierDistance = sphere!.center.distanceTo(new Vector3(outlier.x, outlier.y, outlier.z));
    expect(outlierDistance).toBeLessThanOrEqual(sphere!.radius + 1e-6);
  });

  it("at/above the node threshold, uses the 95th-percentile distance from the centroid, so 3 flung outliers don't dominate", () => {
    const core = ringOfPoints(100, 100); // 100 nodes, all exactly at radius 100
    // 3 outliers placed symmetrically (angles 0/120/240) so they don't drag
    // the overall centroid away from the origin.
    const outliers = ringOfPoints(3, 1000);
    const points = [...core, ...outliers];
    expect(points.length).toBeGreaterThanOrEqual(ROBUST_RADIUS_NODE_THRESHOLD);

    const sphere = robustBoundingSphere(points);

    expect(sphere).not.toBeNull();
    expect(sphere!.center.length()).toBeCloseTo(0, 6);
    // The fit radius is close to the core's own radius (100), not the
    // outliers' 1000 — "at most 110" leaves room for the node-radius/floor
    // term the shared framing clamp adds on top of this pure sphere.
    expect(sphere!.radius).toBeLessThanOrEqual(110);
    // Every one of the 100 core nodes is inside the fitted sphere.
    for (const point of core) {
      const distance = sphere!.center.distanceTo(new Vector3(point.x, point.y, point.z));
      expect(distance).toBeLessThanOrEqual(sphere!.radius + 1e-6);
    }
  });

  it("a small graph (10 nodes + 1 outlier) still gets the full sphere — the outlier is included", () => {
    const core = ringOfPoints(9, 60);
    const outlier = { x: 0, y: 0, z: 900 };
    const points = [...core, outlier]; // 10 total, below the threshold
    expect(points.length).toBe(10);

    const sphere = robustBoundingSphere(points);

    expect(sphere).not.toBeNull();
    const outlierDistance = sphere!.center.distanceTo(new Vector3(outlier.x, outlier.y, outlier.z));
    expect(outlierDistance).toBeLessThanOrEqual(sphere!.radius + 1e-6);
  });
});
