// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import { createOnPointerDownHandler } from "@/features/interaction/adapters/pointerHandlers.down";
import type { PointerHandlerDeps } from "@/features/interaction/adapters/pointerHandlerTypes";
import { useEdgePickStore } from "@/features/interaction/state/edgePickStore";
import type { PointerMemo } from "@/features/interaction/utils";

/** The pointer-down handler with just what a press needs: a canvas or a node adapter. */
const handlerFor = (isCanvas: boolean) =>
  createOnPointerDownHandler({
    isCanvas,
    enableLongPressContextMenu: false,
    pointerMemoRef: { current: new Map<number, PointerMemo>() },
    resolveTarget: () => (isCanvas ? { type: "canvas" } : { type: "node", id: "n1" }),
  } as unknown as PointerHandlerDeps);

const press = (button: number) =>
  new PointerEvent("pointerdown", { button, buttons: button === 2 ? 2 : 1, clientX: 120, clientY: 80, pointerType: "mouse" });

beforeEach(() => useEdgePickStore.setState({ pending: null, last: null }));

describe("a right press asks what connection is under it (#148 M5)", () => {
  it("asks on the canvas, at the press", () => {
    handlerFor(true)({ event: press(2), args: undefined } as never);
    expect(useEdgePickStore.getState().pending).toEqual({ clientX: 120, clientY: 80 });
  });

  it("does not ask for a left press, or a press on a node", () => {
    handlerFor(true)({ event: press(0), args: undefined } as never);
    handlerFor(false)({ event: press(2), args: undefined } as never);
    expect(useEdgePickStore.getState().pending).toBeNull();
  });
});
