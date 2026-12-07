import { describe, expect, it } from "vitest";

import {
  computeStructureHeat,
  STRUCTURE_HEAT_MAX,
  STRUCTURE_HEAT_MIN,
} from "./reheatPolicy";

describe("computeStructureHeat (PX4)", () => {
  it("no delta info → full heat (conservative fallback)", () => {
    expect(computeStructureHeat(undefined)).toBe(STRUCTURE_HEAT_MAX);
  });

  it("tiny delta (1 of 500) → near minimum heat", () => {
    const heat = computeStructureHeat({ added: 1, removed: 0, total: 500 });
    expect(heat).toBeGreaterThanOrEqual(STRUCTURE_HEAT_MIN);
    expect(heat).toBeLessThan(0.11);
  });

  it("30%+ delta → full heat", () => {
    expect(computeStructureHeat({ added: 150, removed: 30, total: 600 })).toBe(
      STRUCTURE_HEAT_MAX,
    );
    expect(computeStructureHeat({ added: 500, removed: 500, total: 500 })).toBe(
      STRUCTURE_HEAT_MAX,
    );
  });

  it("is monotonic in the delta ratio", () => {
    const heats = [1, 10, 50, 100, 200].map((added) =>
      computeStructureHeat({ added, removed: 0, total: 1000 }),
    );
    for (let i = 1; i < heats.length; i += 1) {
      expect(heats[i]!).toBeGreaterThanOrEqual(heats[i - 1]!);
    }
  });
});
