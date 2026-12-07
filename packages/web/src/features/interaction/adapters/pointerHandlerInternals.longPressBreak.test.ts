// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import { LONG_PRESS_SLOP_PX, watchLongPressBreak } from "./pointerHandlerInternals";

const fire = (type: string, pointerId: number, x = 100) =>
  window.dispatchEvent(Object.assign(new MouseEvent(type, { clientX: x, clientY: 100 }), { pointerId }));

describe("watchLongPressBreak", () => {
  it("breaks when the finger moves past the slop, not before", () => {
    const onBreak = vi.fn();
    watchLongPressBreak(1, { x: 100, y: 100 }, onBreak);
    fire("pointermove", 1, 100 + LONG_PRESS_SLOP_PX - 1);
    expect(onBreak).not.toHaveBeenCalled();
    fire("pointermove", 1, 100 + LONG_PRESS_SLOP_PX + 1);
    fire("pointermove", 1, 300);
    expect(onBreak).toHaveBeenCalledTimes(1);
  });

  it("breaks when a second finger comes down, as a pinch begins", () => {
    const onBreak = vi.fn();
    watchLongPressBreak(1, { x: 100, y: 100 }, onBreak);
    fire("pointerdown", 2);
    expect(onBreak).toHaveBeenCalledTimes(1);
  });

  it("stops watching once its finger lifts", () => {
    const onBreak = vi.fn();
    watchLongPressBreak(1, { x: 100, y: 100 }, onBreak);
    fire("pointerup", 1);
    fire("pointerdown", 2);
    fire("pointermove", 1, 400);
    expect(onBreak).not.toHaveBeenCalled();
  });
});
