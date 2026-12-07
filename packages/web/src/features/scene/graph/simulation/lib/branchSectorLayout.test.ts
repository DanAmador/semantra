import { describe, expect, it } from "vitest";

import { planBranchSectors } from "./branchSectorLayout";

describe("planBranchSectors", () => {
  const input = {
    parentId: "root",
    children: [{ id: "high", degree: 12 }, { id: "low", degree: 1 }, { id: "other", degree: 2 }],
    dimensionality: 3 as const,
  };

  it("is deterministic and gives higher-degree children greater angular weight", () => {
    const first = planBranchSectors(input);
    expect(planBranchSectors(input)).toEqual(first);
    expect(first.get("high")!.weight).toBeGreaterThan(first.get("low")!.weight);
  });

  it("uses the full sphere in 3D and the plane in 2D", () => {
    const threeD = planBranchSectors(input);
    expect(new Set(Array.from(threeD.values()).map((item) => Math.sign(item.direction.z))).size).toBeGreaterThan(1);
    const twoD = planBranchSectors({ ...input, dimensionality: 2 });
    expect(Array.from(twoD.values()).every((item) => item.direction.z === 0)).toBe(true);
  });
});
