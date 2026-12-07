import { describe, expect, it } from "vitest";

import { criticalSpring, massFromEdgeCount, MAX_ORIGIN_PULL } from "./springs";

describe("massFromEdgeCount (PX11)", () => {
  it("leaf (0-1 edges) ~= 1, hub heavier, clamped to [1,3]", () => {
    expect(massFromEdgeCount(0)).toBeCloseTo(1, 5);
    expect(massFromEdgeCount(1)).toBeGreaterThan(1);
    expect(massFromEdgeCount(20)).toBeGreaterThan(massFromEdgeCount(3));
    expect(massFromEdgeCount(10_000)).toBeLessThanOrEqual(3);
    expect(massFromEdgeCount(-5)).toBeCloseTo(1, 5); // negative guarded
  });
  it("is monotonic non-decreasing in edge count", () => {
    const ms = [0, 1, 3, 8, 30, 200].map(massFromEdgeCount);
    for (let i = 1; i < ms.length; i++) expect(ms[i]).toBeGreaterThanOrEqual(ms[i - 1]);
  });
});

describe("criticalSpring (PX11)", () => {
  it("kd = 2*sqrt(kp*mass)", () => {
    expect(criticalSpring(1.6, 1).kd).toBeCloseTo(2 * Math.sqrt(1.6), 6);
    expect(criticalSpring(1.6, 4).kd).toBeCloseTo(2 * Math.sqrt(6.4), 6);
    expect(criticalSpring(2, 1).kp).toBe(2);
  });

  it("no overshoot: a critically damped 1-D step settles without crossing the target", () => {
    // Simulate accel = (kp*e - kd*v)/mass with unit-dt Euler; assert max excursion past
    // target < 3% of the initial error (discretization allows a hair).
    for (const mass of [1, 2, 3]) {
      const kp = 0.2; // small kp keeps unit-dt Euler stable
      const { kd } = criticalSpring(kp, mass);
      let x = 100, v = 0;
      const target = 0;
      let maxPast = 0;
      for (let i = 0; i < 5000; i++) {
        const e = target - x;
        const accel = (kp * e - kd * v) / mass;
        v += accel;
        x += v;
        if (x < target) maxPast = Math.max(maxPast, target - x);
      }
      expect(maxPast).toBeLessThan(0.03 * 100); // < 3% of initial error
      expect(Math.abs(x - target)).toBeLessThan(1); // converged
    }
  });

  it("MAX_ORIGIN_PULL is the shared centroid cap (was the 4.0 literal)", () => {
    expect(MAX_ORIGIN_PULL).toBe(4.0);
  });
});
