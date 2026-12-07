import { describe, expect, it } from "vitest";

import { EDGE_CURVE_GLSL, cubicPoint, linkControlPoints } from "./edgeCurve";

const near = (actual: readonly number[], expected: readonly number[]) =>
  actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index]!, 5));

const S = [0, 0, 0] as const;
const E = [9, 0, 0] as const;
const centroids = new Map([
  [1, [0, 3, 0]],
  [2, [9, 3, 0]],
]);
const centroidOf = (group: number) => centroids.get(group) ?? null;

describe("linkControlPoints", () => {
  it("leaves a link straight with no bundling", () => {
    const [c1, c2] = linkControlPoints(S, E, 0, 1, 2, 0, centroidOf);
    near(c1, [3, 0, 0]);
    near(c2, [6, 0, 0]);
  });

  it("leaves a link inside one Group straight, whatever the strength", () => {
    const [c1, c2] = linkControlPoints(S, E, 0, 1, 1, 1, centroidOf);
    near(c1, [3, 0, 0]);
    near(c2, [6, 0, 0]);
  });

  it("pulls a link between two Groups toward both Groups' centres by the strength", () => {
    const [half1, half2] = linkControlPoints(S, E, 0, 1, 2, 0.5, centroidOf);
    near(half1, [1.5, 1.5, 0]);
    near(half2, [7.5, 1.5, 0]);
    const [full1, full2] = linkControlPoints(S, E, 0, 1, 2, 1, centroidOf);
    near(full1, [0, 3, 0]);
    near(full2, [9, 3, 0]);
  });

  it("bundles only the end that has a Group", () => {
    const [c1, c2] = linkControlPoints(S, E, 0, 1, 0, 1, centroidOf);
    near(c1, [0, 3, 0]);
    near(c2, [6, 0, 0]);
    const [d1, d2] = linkControlPoints(S, E, 0, 0, 2, 1, centroidOf);
    near(d1, [3, 0, 0]);
    near(d2, [9, 3, 0]);
  });

  it("does not bundle toward a Group with no members (no centre)", () => {
    const [c1, c2] = linkControlPoints(S, E, 0, 1, 7, 1, centroidOf);
    near(c1, [0, 3, 0]);
    near(c2, [6, 0, 0]);
  });

  it("takes the curve's own bend, as a quadratic would, before bundling", () => {
    // The old `curvature`: a control point off the middle by dist * curvature along the side.
    const [c1, c2] = linkControlPoints(S, E, 0.5, 0, 0, 0, centroidOf);
    // Along x, the side is z.
    expect(c1[2]).not.toBe(0);
    expect(c1[2]).toBeCloseTo(c2[2], 5);
    expect(c1[1]).toBe(0);
  });

  it("brings two links of one pair of Groups to the same lane in the middle", () => {
    const a = linkControlPoints([0, -0.5, 0], [9, -0.5, 0], 0, 1, 2, 1, centroidOf);
    const b = linkControlPoints([0, 0.5, 0], [9, 0.5, 0], 0, 1, 2, 1, centroidOf);
    near(a[0], b[0]);
    near(a[1], b[1]);
  });
});

describe("cubicPoint", () => {
  it("runs from one end to the other", () => {
    const [c1, c2] = linkControlPoints(S, E, 0, 1, 2, 1, centroidOf);
    near(cubicPoint(S, c1, c2, E, 0), S);
    near(cubicPoint(S, c1, c2, E, 1), E);
  });

  it("is the straight line when the controls are on it", () => {
    near(cubicPoint(S, [3, 0, 0], [6, 0, 0], E, 0.5), [4.5, 0, 0]);
  });
});

describe("EDGE_CURVE_GLSL", () => {
  it("defines the curve the visible and the picking shaders both draw", () => {
    for (const name of ["linkControlPoints", "cubicPoint", "cubicTangent", "groupCentroid"]) {
      expect(EDGE_CURVE_GLSL).toContain(name);
    }
  });

  it("writes every float constant as a float literal", () => {
    expect(EDGE_CURVE_GLSL.match(/const float \w+ = -?\d+;/g)).toBeNull();
  });
});
