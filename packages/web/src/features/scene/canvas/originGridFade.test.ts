import { describe, expect, it } from "vitest";

import { ORIGIN_GRID_FADE_DURATION_S, resolveOriginGridFade } from "./originGridFade";

describe("resolveOriginGridFade (M7: the origin grid stops competing with the graph)", () => {
  it("is 1 (fully shown) once it settles with no nodes in the scene", () => {
    let fade = 0;
    for (let i = 0; i < 20; i++) fade = resolveOriginGridFade(fade, false, 0.1, false);
    expect(fade).toBe(1);
  });

  it("goes to 0 once the scene has any nodes", () => {
    let fade = 1;
    for (let i = 0; i < 20; i++) fade = resolveOriginGridFade(fade, true, 0.1, false);
    expect(fade).toBe(0);
  });

  it("eases over the documented ~400ms rather than snapping instantly", () => {
    const halfway = resolveOriginGridFade(1, true, ORIGIN_GRID_FADE_DURATION_S / 2, false);
    expect(halfway).toBeGreaterThan(0);
    expect(halfway).toBeLessThan(1);
  });

  it("reaches the target within the documented fade duration and never overshoots it", () => {
    expect(resolveOriginGridFade(1, true, ORIGIN_GRID_FADE_DURATION_S, false)).toBe(0);
    // A big delta (a dropped/late frame) must clamp at the target, not run past it.
    expect(resolveOriginGridFade(1, true, 10, false)).toBe(0);
    expect(resolveOriginGridFade(0, false, 10, false)).toBe(1);
  });

  it("honours reduced motion: switches instantly, with no partial value", () => {
    expect(resolveOriginGridFade(1, true, 0.001, true)).toBe(0);
    expect(resolveOriginGridFade(0, false, 0.001, true)).toBe(1);
  });

  it("is a no-op once already at the target, regardless of reduced motion", () => {
    expect(resolveOriginGridFade(0, true, 0.1, false)).toBe(0);
    expect(resolveOriginGridFade(1, false, 0.1, true)).toBe(1);
  });
});
