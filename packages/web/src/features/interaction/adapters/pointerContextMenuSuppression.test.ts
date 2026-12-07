// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createOnPointerDownHandler } from "@/features/interaction/adapters/pointerHandlers.down";
import { createOnPointerUpHandler } from "@/features/interaction/adapters/pointerHandlers.upCancel";
import type {
  PointerHandlerDeps,
  PointerSummary,
} from "@/features/interaction/adapters/pointerHandlerTypes";
import { resolveShouldSuppressContextMenu } from "@/features/interaction/adapters/resolveShouldSuppressContextMenu";
import type { InteractionTarget } from "@/features/interaction/intents";
import {
  setCameraDragMenuSuppression,
  useInteractionHubStore,
} from "@/features/interaction/state/interactionHubStore";
import {
  createPointerMemo,
  ensureIntentTarget,
  pointerIdFromPointerEvent,
  resolveInteractionTarget,
  type PointerMemo,
} from "@/features/interaction/utils";
import { attachCameraDragMenuGuard } from "@/features/scene/camera/cameraDragMenuGuard";

/**
 * The REAL decision (`resolveShouldSuppressContextMenu`, also what
 * `usePointerAdapter.ts` calls), fed by the real hub store's live getters.
 * Unlike fix round 1's hand-kept mirror, a future reorder inside that pure
 * function fails this integration test directly instead of only failing a
 * copy that drifted along with it (camera-rereview-verdict.md's test-fidelity
 * gap).
 */
const shouldSuppressContextMenu =
  (isCanvas: boolean) =>
  (event: PointerEvent): boolean => {
    const hub = useInteractionHubStore.getState();
    return resolveShouldSuppressContextMenu({
      isCanvas,
      cameraDragSuppressing: hub.isCameraDragSuppressingContextMenu(),
      contextMenuSuppressed: hub.isContextMenuSuppressed(),
      pointerType: event.pointerType,
      multiTouchActive: false,
    });
  };

const NODE_TARGET: InteractionTarget = { type: "node", id: "n1" };

type DragEventType = "controlstart" | "control" | "controlend";

const makeCameraControlsEmitter = () => {
  const listeners = new Map<DragEventType, Set<() => void>>();
  return {
    addEventListener: (type: DragEventType, listener: () => void) => {
      (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(listener);
    },
    removeEventListener: (type: DragEventType, listener: () => void) => {
      listeners.get(type)?.delete(listener);
    },
    emit: (type: DragEventType) => {
      listeners.get(type)?.forEach((listener) => listener());
    },
  };
};

/** Builds real `PointerHandlerDeps`, node adapter shape (`isCanvas: false`),
 *  wired to the real hit test always resolving the same node. */
const makeNodeDeps = (dispatch: PointerHandlerDeps["dispatch"]): PointerHandlerDeps => {
  const pointerMemoRef = { current: new Map<number, PointerMemo>() };
  const pointerSummaryRef = { current: new Map<number, PointerSummary>() };
  const hitTestFn = () => NODE_TARGET;
  const isCanvas = false;
  return {
    dispatch,
    hitTestFn,
    isCanvas,
    enableHover: true,
    stopHoverPropagation: true,
    enableSelectOnPointerUp: true,
    enableLongPressContextMenu: false,
    enableRightClickContextMenu: true,
    resolvedLongPressDuration: 500,
    clickMoveThresholdPx: 6,
    pointerSummaryRef,
    pointerMemoRef,
    getPointerMemoForEvent: (typedEvent) => {
      const pointerId = pointerIdFromPointerEvent(typedEvent);
      let pointerMemo = pointerMemoRef.current.get(pointerId.id);
      if (!pointerMemo) {
        pointerMemo = createPointerMemo(null, typedEvent);
        pointerMemoRef.current.set(pointerId.id, pointerMemo);
      }
      return { pointerMemo, pointerId };
    },
    resolveTarget: (typedEvent, args, rawEvent) =>
      resolveInteractionTarget({
        typedEvent,
        args,
        rawEvent,
        hitTestFn,
        isCanvas,
        canvasWorldDistance: 200,
      }),
    ensureTarget: (target, rawEvent) =>
      ensureIntentTarget({ target, rawEvent, isCanvas, canvasWorldDistance: 200 }),
    shouldSuppressContextMenu: shouldSuppressContextMenu(isCanvas),
  };
};

const rightClickEvent = (type: "pointerdown" | "pointerup", overrides: Partial<PointerEventInit> = {}) =>
  new PointerEvent(type, {
    pointerId: 1,
    pointerType: "mouse",
    button: 2,
    buttons: type === "pointerdown" ? 2 : 0,
    clientX: 100,
    clientY: 100,
    ...overrides,
  });

const contextMenuDispatches = (dispatch: ReturnType<typeof vi.fn>) =>
  dispatch.mock.calls.filter(
    ([, intent]) => (intent as { type: string }).type === "contextMenu"
  );

describe("C1. The usePointerAdapter.ts reorder now suppresses a genuine, non-drag right-click node context menu", () => {
  beforeEach(() => {
    useInteractionHubStore.setState({
      contextMenuSuppressUntil: 0,
      cameraDragSuppressingContextMenu: false,
    });
  });

  it("a zero-movement right-click on a node dispatches exactly one contextMenu intent", () => {
    const dispatch = vi.fn();
    const deps = makeNodeDeps(dispatch);
    const onPointerDown = createOnPointerDownHandler(deps);
    const onPointerUp = createOnPointerUpHandler(deps);

    // The node's own pointerdown arms the pre-existing, canvas-only
    // suppression window (pointerHandlers.down.ts, unconditional on right
    // mousedown) — this is the flag the C1 regression let leak into the
    // node's own pointerup check.
    onPointerDown({ event: rightClickEvent("pointerdown") });
    onPointerUp({ event: rightClickEvent("pointerup"), buttons: 0 });

    expect(contextMenuDispatches(dispatch)).toHaveLength(1);
  });

  it("a camera right-drag that ends over a node does not open its menu", () => {
    const dispatch = vi.fn();
    const deps = makeNodeDeps(dispatch);
    const onPointerUp = createOnPointerUpHandler(deps);

    // The real camera-drag guard, wired exactly as `useCameraPivotRules.ts`
    // wires it, arms the dedicated camera-drag signal mid-drag.
    const controls = makeCameraControlsEmitter();
    attachCameraDragMenuGuard(controls, setCameraDragMenuSuppression);
    controls.emit("controlstart");
    controls.emit("control");

    // The node never saw this pointer's `pointerdown` (the drag started over
    // the canvas); only the `pointerup` lands on it once the drag ends there.
    onPointerUp({ event: rightClickEvent("pointerup", { clientX: 140, clientY: 140 }), buttons: 0 });

    expect(contextMenuDispatches(dispatch)).toHaveLength(0);
  });
});
