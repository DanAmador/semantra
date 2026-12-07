import {
  clearLongPressIndicator,
  createFallbackTarget,
  tryReleasePointer,
} from "@/features/interaction/adapters/pointerHandlerInternals";
import type {
  PointerHandlerDeps,
  PointerMoveHandlerArgs,
  PointerUpHandlerArgs,
} from "@/features/interaction/adapters/pointerHandlerTypes";
import { suppressCanvasContextMenu } from "@/features/interaction/state/interactionHubStore";
import { asPointerEvent } from "@/features/interaction/utils";

export const createOnPointerUpHandler =
  (deps: PointerHandlerDeps) =>
  ({ event, args, buttons }: PointerUpHandlerArgs) => {
    const typedEvent = asPointerEvent(event);
    if (!typedEvent) {
      return undefined;
    }
    deps.trackTouchPointer?.(typedEvent, "up");
    const { pointerMemo, pointerId } = deps.getPointerMemoForEvent(typedEvent);
    tryReleasePointer(event, pointerId.id);
    pointerMemo.lastEvent = typedEvent;
    clearLongPressIndicator(pointerMemo, pointerId.id);

    const target = deps.resolveTarget(typedEvent, args, event);
    pointerMemo.downTarget = target ?? pointerMemo.downTarget;

    const isRightClick = buttons === 2 || typedEvent.button === 2;
    if (isRightClick && pointerMemo.wasDrag) {
      suppressCanvasContextMenu(500);
    }

    const intentTarget = deps.ensureTarget(pointerMemo.downTarget, event);
    const shouldSuppressMenu = deps.shouldSuppressContextMenu?.(typedEvent) ?? false;

    if (
      deps.enableRightClickContextMenu &&
      !pointerMemo.handledContextMenu &&
      isRightClick &&
      !pointerMemo.wasDrag &&
      !shouldSuppressMenu &&
      (!deps.isCanvas || intentTarget.type === "canvas")
    ) {
      pointerMemo.handledContextMenu = true;
      deps.dispatch(typedEvent, {
        type: "contextMenu",
        target: intentTarget,
        screenPosition: { x: typedEvent.clientX, y: typedEvent.clientY },
      });
      suppressCanvasContextMenu(350);
    } else if (
      pointerMemo.longPressCompleted &&
      !pointerMemo.pathGestureActive &&
      !pointerMemo.handledContextMenu &&
      !pointerMemo.wasDrag &&
      !deps.isCanvas &&
      !isRightClick &&
      intentTarget.type === "node" &&
      typeof intentTarget.id === "string"
    ) {
      // Branch (a): touch long-press completed on this node and released in
      // place (never dragged past slop) → Explore (opens Node Details + selects).
      deps.dispatch(typedEvent, {
        type: "explore",
        target: intentTarget,
      });
    } else if (
      deps.enableSelectOnPointerUp &&
      !pointerMemo.handledContextMenu &&
      !pointerMemo.wasDrag &&
      !deps.isCanvas &&
      !isRightClick
    ) {
      deps.dispatch(typedEvent, {
        type: "selectEnd",
        target: intentTarget,
        wasDrag: false,
      });
    }

    deps.pointerSummaryRef.current.set(pointerId.id, {
      handledContextMenu: pointerMemo.handledContextMenu,
      wasDrag: pointerMemo.wasDrag,
    });
    // Keep the summary readable for the synthetic `click` that the browser fires
    // immediately after `pointerup`, then drop it one macrotask later. This is an
    // event-ordering seam, not a timed animation, so it stays on the raw scheduler.
    window.setTimeout(() => {
      deps.pointerSummaryRef.current.delete(pointerId.id);
    }, 0);

    if (pointerMemo.dragIntentSource === "pointer" && pointerMemo.wasDrag) {
      deps.dispatch(typedEvent, {
        type: "dragEnd",
        target: intentTarget,
      });
    }

    deps.pointerMemoRef.current.delete(pointerId.id);
    return pointerMemo;
  };

export const createOnPointerCancelHandler =
  (deps: PointerHandlerDeps) =>
  ({ event }: PointerMoveHandlerArgs) => {
    const typedEvent = asPointerEvent(event);
    if (!typedEvent) {
      return undefined;
    }
    deps.trackTouchPointer?.(typedEvent, "cancel");
    const { pointerMemo, pointerId } = deps.getPointerMemoForEvent(typedEvent);
    tryReleasePointer(event, pointerId.id);
    clearLongPressIndicator(pointerMemo, pointerId.id);

    if (pointerMemo.wasDrag) {
      const target = pointerMemo.downTarget ?? createFallbackTarget(deps.isCanvas);
      deps.dispatch(typedEvent, {
        type: "dragEnd",
        target,
      });
    }

    deps.pointerMemoRef.current.delete(pointerId.id);
    deps.pointerSummaryRef.current.delete(pointerId.id);
  };
