// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { focusCanvasOnPress } from "./CanvasInteractionEvents";

const RING = "canvas:focus:not([data-pointer-focus])";

const setUp = () => {
  document.body.innerHTML = "<button>Before</button><canvas tabindex='0'></canvas>";
  const canvas = document.querySelector("canvas")!;
  focusCanvasOnPress(canvas);
  return { canvas, button: document.querySelector("button")! };
};
const press = (canvas: HTMLCanvasElement) => canvas.dispatchEvent(new Event("pointerdown", { bubbles: true }));
const key = (canvas: HTMLCanvasElement, name: string) =>
  canvas.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));

afterEach(() => {
  document.body.innerHTML = "";
});

// jsdom does not decide `:focus-visible` as a browser does, so these check the mark that holds the ring back.
describe("focusCanvasOnPress", () => {
  it("focuses the canvas on a press and holds the ring back", () => {
    const { canvas } = setUp();
    press(canvas);
    expect(document.activeElement).toBe(canvas);
    expect(document.querySelector(RING)).toBeNull();
  });

  it("allows the ring for focus without a press, and again after a press once focus moved on", () => {
    const { canvas, button } = setUp();
    canvas.focus();
    expect(document.querySelector(RING)).toBe(canvas);
    press(canvas);
    button.focus();
    canvas.focus();
    expect(document.querySelector(RING)).toBe(canvas);
  });

  it("allows the ring once a key is used after a press, but not for a modifier alone", () => {
    const { canvas } = setUp();
    press(canvas);
    key(canvas, "Shift");
    expect(document.querySelector(RING)).toBeNull();
    key(canvas, "ArrowRight");
    expect(document.querySelector(RING)).toBe(canvas);
  });
});
