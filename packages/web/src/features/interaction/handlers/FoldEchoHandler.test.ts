// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { FoldEchoHandler } from "./FoldEchoHandler";

import { markFoldClick } from "@/features/interaction/lib/foldEcho";

const press = (x: number, y: number, at: number) => {
  const event = new MouseEvent("pointerdown", { clientX: x, clientY: y });
  Object.defineProperty(event, "timeStamp", { value: at });
  window.dispatchEvent(event);
};

const modifiers = { shift: false, ctrl: false, alt: false, meta: false };
const node = { type: "selectEnd", target: { type: "node", id: "a" }, modifiers } as never;
const canvas = { type: "clear", source: "pointer", target: { type: "canvas", id: null }, modifiers } as never;

const echo = new FoldEchoHandler();

describe("FoldEchoHandler: the second click of a double click that folded or opened a Group", () => {
  it("takes it, whatever it lands on, but not the first", () => {
    press(100, 100, 1000);
    markFoldClick();
    expect(echo.canHandle(node)).toBe(false);
    press(102, 101, 1200);
    expect(echo.canHandle(node)).toBe(true);
    expect(echo.canHandle(canvas)).toBe(true);
  });

  it("leaves a later click, one elsewhere, one with keys held and Escape", () => {
    press(100, 100, 1000);
    markFoldClick();
    press(100, 100, 1600);
    expect(echo.canHandle(node)).toBe(false);
    press(100, 100, 2000);
    markFoldClick();
    press(160, 100, 2100);
    expect(echo.canHandle(node)).toBe(false);
    press(100, 100, 2200);
    expect(echo.canHandle({ ...(node as object), modifiers: { ...modifiers, meta: true } } as never)).toBe(false);
    expect(echo.canHandle({ ...(canvas as object), source: "keyboard" } as never)).toBe(false);
  });
});
