import { describe, it, expect } from "vitest";

import { clamp } from "./math";

describe("clamp", () => {
  it("returns value when within bounds", () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(0, 0, 10)).toBe(0);
    expect(clamp(10, 0, 10)).toBe(10);
  });

  it("returns min when value is below min", () => {
    expect(clamp(-5, 0, 10)).toBe(0);
    expect(clamp(-100, 0, 10)).toBe(0);
  });

  it("returns max when value is above max", () => {
    expect(clamp(15, 0, 10)).toBe(10);
    expect(clamp(100, 0, 10)).toBe(10);
  });

  it("handles negative ranges", () => {
    expect(clamp(-5, -10, -1)).toBe(-5);
    expect(clamp(-15, -10, -1)).toBe(-10);
    expect(clamp(5, -10, -1)).toBe(-1);
  });

  it("handles min > max correctly (max wins via Math.min/max order)", () => {
    expect(clamp(5, 10, 0)).toBe(0);
    expect(clamp(15, 10, 0)).toBe(0);
    expect(clamp(-5, 10, 0)).toBe(0);
  });

  it("handles floating point values", () => {
    expect(clamp(0.5, 0, 1)).toBe(0.5);
    expect(clamp(1.5, 0, 1)).toBe(1);
    expect(clamp(-0.5, 0, 1)).toBe(0);
  });

  it("handles zero correctly", () => {
    expect(clamp(0, -10, 10)).toBe(0);
    expect(clamp(0, 0, 10)).toBe(0);
    expect(clamp(0, -10, 0)).toBe(0);
  });

  it("handles single value range", () => {
    expect(clamp(5, 10, 10)).toBe(10);
    expect(clamp(0, 10, 10)).toBe(10);
  });

  it("handles Infinity and -Infinity correctly", () => {
    expect(clamp(Infinity, 0, 10)).toBe(10);
    expect(clamp(-Infinity, 0, 10)).toBe(0);
    expect(clamp(5, -Infinity, Infinity)).toBe(5);
  });

  it("passes through NaN (no special handling)", () => {
    expect(Number.isNaN(clamp(NaN, 0, 10))).toBe(true);
  });
});
