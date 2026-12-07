import { describe, expect, it } from "vitest";

import {
  buildEdgeActiveStates,
  buildNodeActiveStates,
  computeActiveStateSignature,
} from "@/features/scene/graph/simulation/domain/buildActiveStateBuffers";

describe("buildEdgeActiveStates", () => {
  it("defaults every slot to active", () => {
    const buf = buildEdgeActiveStates([], 3);
    expect(Array.from(buf)).toEqual([1, 1, 1]);
  });

  it("marks only links with active === false as inactive", () => {
    const buf = buildEdgeActiveStates(
      [{ active: false }, { active: true }, {}],
      3,
    );
    expect(Array.from(buf)).toEqual([0, 1, 1]);
  });

  it("clamps to linkCount when more links are provided", () => {
    const buf = buildEdgeActiveStates(
      [{ active: false }, { active: false }, { active: false }],
      2,
    );
    expect(buf).toHaveLength(2);
    expect(Array.from(buf)).toEqual([0, 0]);
  });

  it("leaves trailing slots active when fewer links are provided", () => {
    const buf = buildEdgeActiveStates([{ active: false }], 3);
    expect(Array.from(buf)).toEqual([0, 1, 1]);
  });
});

describe("buildNodeActiveStates", () => {
  it("returns undefined when not in hide mode", () => {
    expect(
      buildNodeActiveStates(["a", "b"], false, new Set(["a"])),
    ).toBeUndefined();
  });

  it("marks focused nodes active and others inactive in hide mode", () => {
    const buf = buildNodeActiveStates(["a", "b", "c"], true, new Set(["a", "c"]));
    expect(buf).toBeDefined();
    expect(Array.from(buf!)).toEqual([1, 0, 1]);
  });

  it("returns an all-zero buffer when focus set is empty", () => {
    const buf = buildNodeActiveStates(["a", "b"], true, new Set());
    expect(Array.from(buf!)).toEqual([0, 0]);
  });
});

describe("computeActiveStateSignature", () => {
  it("encodes length and is stable for identical buffers", () => {
    const a = Uint8Array.from([1, 0, 1]);
    const b = Uint8Array.from([1, 0, 1]);
    expect(computeActiveStateSignature(a)).toBe(computeActiveStateSignature(b));
    expect(computeActiveStateSignature(a).startsWith("3:")).toBe(true);
  });

  it("changes when contents change", () => {
    const a = Uint8Array.from([1, 0, 1]);
    const b = Uint8Array.from([1, 1, 1]);
    expect(computeActiveStateSignature(a)).not.toBe(
      computeActiveStateSignature(b),
    );
  });

  it("is order sensitive", () => {
    const a = Uint8Array.from([1, 0]);
    const b = Uint8Array.from([0, 1]);
    expect(computeActiveStateSignature(a)).not.toBe(
      computeActiveStateSignature(b),
    );
  });

  it("distinguishes buffers of different lengths with the same hash inputs", () => {
    const a = Uint8Array.from([0]);
    const b = Uint8Array.from([0, 0]);
    expect(computeActiveStateSignature(a)).not.toBe(
      computeActiveStateSignature(b),
    );
  });
});
