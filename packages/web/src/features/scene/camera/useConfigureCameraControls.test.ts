import { describe, expect, it } from "vitest";

import {
  POINTER_ROTATE_SPEED,
  TOUCH_DOLLY_SPEED,
  TOUCH_ROTATE_SPEED,
  WHEEL_DOLLY_SPEED,
} from "./useConfigureCameraControls";

/** camera-controls (2.10): one mouse notch scales the distance by 0.95^(10 * dollySpeed). */
const perNotch = (speed: number) => Math.pow(0.95, 10 * speed);
/** Notches to close from the whole graph to about a dozen nodes (a fifth of the distance). */
const notchesToDozen = (speed: number) => Math.log(0.21) / Math.log(perNotch(speed));
/** Degrees turned by a drag of `px` on an 800 px tall canvas (camera-controls: 2 PI * speed * dx / height). */
const turnDegrees = (speed: number, px: number) => ((2 * Math.PI * speed * px) / 800) * (180 / Math.PI);

describe("camera feel (quiet scene 139: smaller zoom and orbit steps)", () => {
  it("takes about ten wheel notches, not five, from the whole graph to a dozen nodes", () => {
    expect(notchesToDozen(0.6)).toBeCloseTo(5, 0);
    expect(notchesToDozen(WHEEL_DOLLY_SPEED)).toBeGreaterThan(9);
    expect(notchesToDozen(WHEEL_DOLLY_SPEED)).toBeLessThan(11);
  });

  it("turns the graph about an eighth of a turn for a 140 px drag, half of before", () => {
    expect(turnDegrees(POINTER_ROTATE_SPEED, 140)).toBeCloseTo(turnDegrees(0.9, 140) / 2, 6);
    expect(turnDegrees(POINTER_ROTATE_SPEED, 140)).toBeLessThan(45);
  });

  it("leaves touch pinch and one-finger orbit as they were", () => {
    expect(TOUCH_DOLLY_SPEED).toBe(0.6);
    expect(TOUCH_ROTATE_SPEED).toBe(0.9);
  });
});
