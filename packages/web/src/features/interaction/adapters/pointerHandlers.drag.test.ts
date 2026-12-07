// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import { createOnDragStartHandler } from "./pointerHandlers.drag";
import type { PointerHandlerDeps } from "./pointerHandlerTypes";

import { createPointerMemo } from "@/features/interaction/utils";

const nodeTarget = { type: "node" as const, id: "n1" };

/** A mouse move that the gesture recognised as a drag, `x` px right of where it went down. */
const moveEvent = (x: number) => new MouseEvent("pointermove", { clientX: x, clientY: 10, buttons: 1 });

const makeDeps = () => {
  const memo = createPointerMemo(nodeTarget, new MouseEvent("pointerdown") as PointerEvent);
  const dispatch = vi.fn();
  const deps = {
    dispatch,
    isCanvas: false,
    dragPointerButtons: 1,
    getPointerMemoForEvent: () => ({ pointerMemo: memo, pointerId: { id: 1 } }),
    resolveTarget: () => nodeTarget,
  } as unknown as PointerHandlerDeps;
  return { deps, dispatch };
};

describe("createOnDragStartHandler (#109)", () => {
  it("tells the drag where the pointer went down, a few pixels before the drag was recognised", () => {
    const { deps, dispatch } = makeDeps();
    createOnDragStartHandler(deps)({ event: moveEvent(40), initial: [12, 10] });

    const [, intent] = dispatch.mock.calls[0];
    expect(intent.type).toBe("dragStart");
    expect(intent.screenPosition).toEqual({ x: 40, y: 10 });
    expect(intent.originScreenPosition).toEqual({ x: 12, y: 10 });
  });

  it("drags the node the pointer went down on, not one it crossed before the drag was recognised", () => {
    const { deps, dispatch } = makeDeps();
    // A fast grab: by the time the drag is recognised the pointer is over another node.
    deps.resolveTarget = () => ({ type: "node", id: "n2" });
    createOnDragStartHandler(deps)({ event: moveEvent(40), initial: [12, 10] });

    const [, intent] = dispatch.mock.calls[0];
    expect(intent.target).toEqual(nodeTarget);
  });

  it("leaves it out when the gesture does not know it", () => {
    const { deps, dispatch } = makeDeps();
    createOnDragStartHandler(deps)({ event: moveEvent(40) });

    const [, intent] = dispatch.mock.calls[0];
    expect(intent).not.toHaveProperty("originScreenPosition");
  });
});
