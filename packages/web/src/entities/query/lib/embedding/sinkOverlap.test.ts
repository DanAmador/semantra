import { describe, expect, it } from "vitest";

import { describeOverlap, sinkCentroid, sinkOverlapMatrix } from "./sinkOverlap";

describe("sinkCentroid", () => {
  it("returns the single vector (normalized) for a one-vector set", () => {
    const c = sinkCentroid([new Float32Array([1, 0, 0])]);
    expect(c).not.toBeNull();
    expect(Array.from(c!)).toEqual([1, 0, 0]);
  });

  it("normalizes the mean of unit vectors along orthogonal axes", () => {
    // mean of [1,0] and [0,1] points along [1,1] → normalized [√.5, √.5].
    const c = sinkCentroid([new Float32Array([1, 0]), new Float32Array([0, 1])]);
    expect(c).not.toBeNull();
    expect(c![0]).toBeCloseTo(Math.SQRT1_2);
    expect(c![1]).toBeCloseTo(Math.SQRT1_2);
  });

  it("returns null for an empty input", () => {
    expect(sinkCentroid([])).toBeNull();
  });

  it("returns null when the summed vector has zero norm (cancels out)", () => {
    expect(sinkCentroid([new Float32Array([1, 0]), new Float32Array([-1, 0])])).toBeNull();
  });

  it("throws on a dimension mismatch within the set", () => {
    expect(() =>
      sinkCentroid([new Float32Array([1, 0]), new Float32Array([1, 0, 0])])
    ).toThrow();
  });
});

describe("sinkOverlapMatrix", () => {
  it("scores identical matched sets as fully overlapping (1)", () => {
    const matrix = sinkOverlapMatrix([
      { sinkId: "a", matchedVectors: [new Float32Array([1, 0])] },
      { sinkId: "b", matchedVectors: [new Float32Array([1, 0])] },
    ]);
    expect(matrix.get("a")!.get("b")).toBeCloseTo(1);
  });

  it("scores orthogonal matched sets as non-overlapping (0) and is symmetric", () => {
    const matrix = sinkOverlapMatrix([
      { sinkId: "a", matchedVectors: [new Float32Array([1, 0])] },
      { sinkId: "b", matchedVectors: [new Float32Array([0, 1])] },
    ]);
    expect(matrix.get("a")!.get("b")).toBeCloseTo(0);
    expect(matrix.get("b")!.get("a")).toBeCloseTo(0);
  });

  it("omits the diagonal (no sink overlaps itself)", () => {
    const matrix = sinkOverlapMatrix([
      { sinkId: "a", matchedVectors: [new Float32Array([1, 0])] },
      { sinkId: "b", matchedVectors: [new Float32Array([0, 1])] },
    ]);
    expect(matrix.get("a")!.has("a")).toBe(false);
    expect(matrix.get("b")!.has("b")).toBe(false);
  });

  it("excludes a sink with no resolvable centroid (empty matched set)", () => {
    const matrix = sinkOverlapMatrix([
      { sinkId: "a", matchedVectors: [new Float32Array([1, 0])] },
      { sinkId: "empty", matchedVectors: [] },
    ]);
    expect(matrix.has("empty")).toBe(false);
    // With only one scorable sink there are no pairs at all.
    expect(matrix.get("a")).toBeUndefined();
  });

  it("returns an empty matrix for fewer than two scorable sinks", () => {
    expect(sinkOverlapMatrix([]).size).toBe(0);
    expect(
      sinkOverlapMatrix([{ sinkId: "a", matchedVectors: [new Float32Array([1, 0])] }]).size
    ).toBe(0);
  });
});

describe("describeOverlap", () => {
  it("renders one line per unordered pair, sorted by score descending", () => {
    const matrix = sinkOverlapMatrix([
      { sinkId: "a", matchedVectors: [new Float32Array([1, 0])] },
      { sinkId: "b", matchedVectors: [new Float32Array([1, 0])] }, // a↔b = 1.00
      { sinkId: "c", matchedVectors: [new Float32Array([0, 1])] }, // a↔c = b↔c = 0.00
    ]);
    const lines = describeOverlap(matrix);
    // 3 sinks → 3 unordered pairs, no duplicates from the symmetric matrix.
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe("a ↔ b: 1.00");
    expect(lines).toContain("a ↔ c: 0.00");
    expect(lines).toContain("b ↔ c: 0.00");
  });
});
