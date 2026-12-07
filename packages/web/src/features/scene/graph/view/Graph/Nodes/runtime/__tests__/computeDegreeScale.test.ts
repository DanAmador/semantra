import { describe, it, expect } from "vitest";

import {
  computeDegreeScale,
  DEGREE_SCALE_BASE,
  DEGREE_SCALE_MAX,
  DEGREE_SCALE_SLOPE,
} from "../computeDegreeScale";

// Reference implementation of the ORIGINAL inline curve, byte-for-byte, so the
// extraction is provably behavior-preserving:
//   Math.min(6, Math.log2(edgeCount + 1) * 1.5 + 1.25)
const originalCurve = (edgeCount: number) =>
  Math.min(6, Math.log2(edgeCount + 1) * 1.5 + 1.25);

describe("computeDegreeScale", () => {
  it("named constants match the original inline curve literals", () => {
    expect(DEGREE_SCALE_SLOPE).toBe(1.5);
    expect(DEGREE_SCALE_BASE).toBe(1.25);
    expect(DEGREE_SCALE_MAX).toBe(6);
  });

  it("edgeCount = 0 -> BASE (log2(1) = 0)", () => {
    // log2(0 + 1) * 1.5 + 1.25 = 0 + 1.25
    expect(computeDegreeScale(0)).toBe(1.25);
    expect(computeDegreeScale(0)).toBe(originalCurve(0));
  });

  it("edgeCount = 1 -> log2(2) * slope + base = 2.75", () => {
    // log2(2) = 1 -> 1 * 1.5 + 1.25 = 2.75
    expect(computeDegreeScale(1)).toBeCloseTo(2.75, 12);
    expect(computeDegreeScale(1)).toBe(originalCurve(1));
  });

  it("caps at max (6) for large N", () => {
    // log2(1024 + 1) ~= 10.0014 -> 10.0014 * 1.5 + 1.25 ~= 16.25, clamped to 6
    expect(computeDegreeScale(1023)).toBe(6);
    expect(computeDegreeScale(1_000_000)).toBe(6);
    expect(computeDegreeScale(1023)).toBe(originalCurve(1023));
  });

  it("respects a custom max option", () => {
    expect(computeDegreeScale(1023, { max: 3 })).toBe(3);
    // custom max above the natural value does not raise the curve
    expect(computeDegreeScale(0, { max: 100 })).toBe(1.25);
  });

  it("matches the original curve across a sweep of edge counts", () => {
    for (const n of [0, 1, 2, 3, 7, 15, 31, 63, 127, 255, 511, 4095]) {
      expect(computeDegreeScale(n)).toBe(originalCurve(n));
    }
  });
});
