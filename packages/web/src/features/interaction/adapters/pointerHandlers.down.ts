import { armCanvasSelectionTool, holdLongPressedNode } from "@/features/interaction/adapters/longPressGrammar";
import {
  clearLongPressIndicator,
  startLongPressIndicator,
  tryCapturePointer,
  watchLongPressBreak,
} from "@/features/interaction/adapters/pointerHandlerInternals";
import type {
  PointerEventHandlerArgs,
  PointerHandlerDeps,
} from "@/features/interaction/adapters/pointerHandlerTypes";
import { useEdgePickStore } from "@/features/interaction/state/edgePickStore";
import { suppressCanvasContextMenu } from "@/features/interaction/state/interactionHubStore";
import { pointerIdFromPointerEvent , createPointerMemo , asPointerEvent } from "@/features/interaction/utils";

export const createOnPointerDownHandler =
  (deps: PointerHandlerDeps) =>
  ({ event, args }: PointerEventHandlerArgs) => {
    const typedEvent = asPointerEvent(event);
    if (!typedEvent) {
      return undefined;
    }
    deps.trackTouchPointer?.(typedEvent, "down");
    const isRightClick = typedEvent.button === 2 || typedEvent.buttons === 2;
    if (!deps.isCanvas && isRightClick && typedEvent.pointerType === "mouse") {
      suppressCanvasContextMenu(500);
    }
    // A right press on the canvas asks what connection is under it, for the relation menu.
    if (deps.isCanvas && isRightClick) {
      useEdgePickStore.getState().request(typedEvent.clientX, typedEvent.clientY);
    }

    const target = deps.resolveTarget(typedEvent, args, event);
    if (!target && deps.onPointerMiss) {
      deps.onPointerMiss(typedEvent);
    }

    const memo = createPointerMemo(target, typedEvent);
    const pointerId = pointerIdFromPointerEvent(typedEvent);
    deps.pointerMemoRef.current.set(pointerId.id, memo);
    tryCapturePointer(event, pointerId.id);

    if (
      deps.enableLongPressContextMenu &&
      (typedEvent.pointerType === "touch" || typedEvent.pointerType === "pen")
    ) {
      startLongPressIndicator(memo, pointerId.id, deps.resolvedLongPressDuration);
      // A finger that moves off or is joined by another is not long-pressing.
      const stopWatchingBreak = watchLongPressBreak(
        pointerId.id,
        { x: typedEvent.clientX, y: typedEvent.clientY },
        () => {
          memo.wasDrag = true;
          clearLongPressIndicator(memo, pointerId.id);
        },
      );
      memo.longPressTimeoutId = window.setTimeout(() => {
        stopWatchingBreak();
        if (memo.handledContextMenu || memo.wasDrag) {
          return;
        }
        const sourceEvent = memo.lastEvent ?? typedEvent;
        if (deps.shouldSuppressContextMenu?.(sourceEvent)) {
          clearLongPressIndicator(memo, pointerId.id);
          return;
        }
        const intentTarget = deps.ensureTarget(memo.downTarget, sourceEvent);

        // Branch (c): completion on empty canvas arms the selection tool instead
        // of opening the context menu (touch canvas menu is retired).
        if (deps.isCanvas) {
          if (intentTarget.type !== "canvas") {
            clearLongPressIndicator(memo, pointerId.id);
            return;
          }
          clearLongPressIndicator(memo, pointerId.id);
          memo.handledContextMenu = true;
          armCanvasSelectionTool();
          return;
        }

        // Branches (a)/(b): completion on a node "arms" the pointer (fill ring
        // stays as the armed cue); up handler explores on release-in-place,
        // drag handler hands off to the path gizmo on drag-off.
        if (intentTarget.type === "node" && typeof intentTarget.id === "string") {
          memo.downTarget = intentTarget;
          memo.longPressCompleted = true;
          // A finger now holds the node: the camera stops under it, and a drag off draws a path.
          if (typedEvent.pointerType === "touch") {
            holdLongPressedNode(
              intentTarget.id,
              pointerId.id,
              { x: sourceEvent.clientX, y: sourceEvent.clientY },
              () => {
                memo.wasDrag = true;
                memo.dragIntentSource = "gesture";
                memo.pathGestureActive = true;
              },
            );
          }
          return;
        }

        clearLongPressIndicator(memo, pointerId.id);
      }, deps.resolvedLongPressDuration);
    }

    return memo;
  };
