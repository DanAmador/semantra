import { afterEach, describe, expect, it } from "vitest";

import {
  DOUBLE_TAP_MS,
  DOUBLE_TAP_SLOP_PX,
  isDoubleTapEcho,
  notePointerDown,
  registerTap,
  resetTouchDoubleTap,
} from "./touchDoubleTap";

afterEach(resetTouchDoubleTap);

describe("touch double-tap", () => {
  it("is two finger taps close together in time and place", () => {
    notePointerDown("touch");
    expect(registerTap(100, 100, 0)).toBe(false);
    notePointerDown("touch");
    expect(registerTap(110, 104, DOUBLE_TAP_MS - 50)).toBe(true);
  });

  it("uses the pair up, so a third tap starts over", () => {
    notePointerDown("touch");
    registerTap(100, 100, 0);
    registerTap(100, 100, 100);
    expect(registerTap(100, 100, 200)).toBe(false);
  });

  it("is not two taps too far apart in time or place", () => {
    notePointerDown("touch");
    registerTap(100, 100, 0);
    expect(registerTap(100, 100, DOUBLE_TAP_MS + 1)).toBe(false);
    expect(registerTap(100 + DOUBLE_TAP_SLOP_PX + 1, 100, DOUBLE_TAP_MS + 50)).toBe(false);
  });

  it("leaves the mouse to the browser's double-click", () => {
    notePointerDown("mouse");
    expect(registerTap(100, 100, 0)).toBe(false);
    expect(registerTap(100, 100, 100)).toBe(false);
    expect(isDoubleTapEcho(100)).toBe(false);
  });

  it("takes a dblclick after a finger's taps as their echo", () => {
    notePointerDown("touch");
    expect(isDoubleTapEcho(0)).toBe(true);
  });
});
