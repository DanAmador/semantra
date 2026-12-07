import { describe, expect, it } from "vitest";

import { BatchedEdgesMaterial } from "./BatchedEdgesMaterial";
import { hubFade } from "./hubFade";

describe("hubFade", () => {
  it("pins the curve", () => {
    expect(hubFade(10)).toBe(1);
    expect(hubFade(80)).toBe(1);
    expect(hubFade(320)).toBeCloseTo(0.5, 6);
    expect(hubFade(10000)).toBe(0.22);
    expect(hubFade(0)).toBe(1);
  });
});

describe("hub fade in the link shader", () => {
  it("applies only to links at rest, never to a hovered or selected neighbourhood", () => {
    const { fragmentShader: src } = new BatchedEdgesMaterial();
    const rest = src.indexOf("if (sCur == STATE_DEFAULT || sCur == STATE_DIMMED) {");
    const fade = src.indexOf("opacity *= vHubFade");
    const afterRest = src.indexOf("With a focus, the rest drops back");
    expect(rest).toBeGreaterThan(-1);
    expect(fade).toBeGreaterThan(rest);
    expect(fade).toBeLessThan(afterRest);
  });
});
