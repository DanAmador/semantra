import { describe, expect, it } from "vitest";

import { planPropertySectorGeometry } from "./propertySectorGeometry";

const vector = (...values: number[]) => new Float32Array(values);

describe("planPropertySectorGeometry", () => {
  it("uses a deterministic nearest-neighbour property order and appends missing vectors", () => {
    const geometry = planPropertySectorGeometry(vector(1, 0), [
      { propertyId: "P3", childCount: 1 },
      { propertyId: "P2", childCount: 1, vector: vector(0.9, 0.1) },
      { propertyId: "P1", childCount: 1, vector: vector(1, 0) },
    ]);

    expect(Array.from(geometry.orderByPropertyId.entries())).toEqual([
      ["P1", 0], ["P2", 1], ["P3", 2],
    ]);
  });

  it("maps parent-property cosine into bounded salience", () => {
    const geometry = planPropertySectorGeometry(vector(1, 0), [
      { propertyId: "P1", childCount: 1, vector: vector(-1, 0) },
      { propertyId: "P2", childCount: 1, vector: vector(0, 1) },
      { propertyId: "P3", childCount: 1, vector: vector(1, 0) },
      { propertyId: "P4", childCount: 1 },
    ]);

    expect(geometry.salienceByPropertyId.get("P1")).toBeCloseTo(0.75);
    expect(geometry.salienceByPropertyId.get("P2")).toBeCloseTo(1);
    expect(geometry.salienceByPropertyId.get("P3")).toBeCloseTo(1.25);
    expect(geometry.salienceByPropertyId.get("P4")).toBe(1);
  });
});
