import { describe, expect, it } from "vitest";

import { sinkOverlapMatrix } from "./sinkOverlap";
import { assembleSinkOverlapInputs } from "./sinkOverlapAssembly";

const vec = (...xs: number[]) => Float32Array.from(xs);

describe("assembleSinkOverlapInputs (SK3)", () => {
  const vectors: Record<string, Float32Array> = {
    a1: vec(1, 0),
    a2: vec(1, 0),
    b1: vec(0, 1),
  };
  const getVector = (id: string) => vectors[id];

  it("resolves positive members to vectors, skips missing", () => {
    const influence = new Map([
      ["A", new Map([["a1", 0.9], ["a2", 0.5], ["ghost", 0.8]])], // ghost has no vector
      ["B", new Map([["b1", 0.7]])],
    ]);
    const inputs = assembleSinkOverlapInputs(influence, getVector);
    const a = inputs.find((i) => i.sinkId === "A")!;
    expect(a.matchedVectors).toHaveLength(2); // ghost skipped
    expect(inputs.find((i) => i.sinkId === "B")!.matchedVectors).toHaveLength(1);
  });

  it("excludes non-positive (rejected/zero) members", () => {
    const influence = new Map([
      ["A", new Map([["a1", 0.9], ["a2", -0.5], ["b1", 0]])],
    ]);
    const inputs = assembleSinkOverlapInputs(influence, getVector);
    expect(inputs[0]!.matchedVectors).toHaveLength(1); // only a1
  });

  it("keeps an empty-member sink as an entry that sinkOverlapMatrix then drops", () => {
    const influence = new Map([
      ["A", new Map([["a1", 0.9]])],
      ["Empty", new Map<string, number>()],
    ]);
    const inputs = assembleSinkOverlapInputs(influence, getVector);
    expect(inputs.find((i) => i.sinkId === "Empty")!.matchedVectors).toEqual([]);
    // Empty has no resolvable centroid → never appears in the matrix.
    const matrix = sinkOverlapMatrix(inputs);
    expect(matrix.has("Empty")).toBe(false);
  });

  it("propagates a dimension mismatch through sinkOverlapMatrix (mixed models = real bug)", () => {
    const influence = new Map([
      ["A", new Map([["a1", 0.9], ["mix", 0.5]])],
    ]);
    const withMismatch = (id: string) => (id === "mix" ? vec(1, 0, 0) : vectors[id]);
    const inputs = assembleSinkOverlapInputs(influence, withMismatch);
    expect(() => sinkOverlapMatrix(inputs)).toThrow(/length mismatch/);
  });

  it("produces inputs whose matrix cosine reflects vector alignment", () => {
    const influence = new Map([
      ["A", new Map([["a1", 0.9], ["a2", 0.6]])], // direction (1,0)
      ["B", new Map([["b1", 0.7]])], // direction (0,1) → cosine 0
    ]);
    const matrix = sinkOverlapMatrix(assembleSinkOverlapInputs(influence, getVector));
    expect(matrix.get("A")!.get("B")).toBeCloseTo(0);
  });
});
