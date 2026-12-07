import {
  clearLongPressIndicator,
  createFallbackTarget,
  isDragAllowedForPointer,
  stopEventPropagation,
} from "@/features/interaction/adapters/pointerHandlerInternals";
import type {
  PointerHandlerDeps,
  PointerMoveHandlerArgs,
} from "@/features/interaction/adapters/pointerHandlerTypes";
import { updatePointerMovement , asPointerEvent } from "@/features/interaction/utils";

export const createOnPointerMoveHandler =
  (deps: PointerHandlerDeps) =>
  ({ event, args }: PointerMoveHandlerArgs) => {
    const typedEvent = asPointerEvent(event);
    if (!typedEvent) {
      return undefined;
    }

    const shouldTrackMovement =
      typedEvent.pointerType === "touch" ||
      typedEvent.pointerType === "pen" ||
      (typedEvent.buttons !== 0 &&
        isDragAllowedForPointer(typedEvent, deps.dragPointerButtons));

    if (shouldTrackMovement) {
      const { pointerMemo, pointerId } = deps.getPointerMemoForEvent(typedEvent);
      const startedDrag = updatePointerMovement(
        pointerMemo,
        typedEvent,
        deps.clickMoveThresholdPx
      );

      if (startedDrag) {
        clearLongPressIndicator(pointerMemo, pointerId.id);
        if (
          typedEvent.pointerType !== "mouse" &&
          pointerMemo.dragIntentSource !== "gesture"
        ) {
          const target =
            pointerMemo.downTarget ??
            deps.ensureTarget(pointerMemo.downTarget, typedEvent);
          if (target && target.type !== "ui") {
            pointerMemo.dragIntentSource = "pointer";
            deps.dispatch(typedEvent, {
              type: "dragStart",
              target,
              worldAnchor: target.worldPosition ?? { x: 0, y: 0, z: 0 },
              screenPosition: {
                x: typedEvent.clientX,
                y: typedEvent.clientY,
              },
            });
          }
        }
        return;
      }

      if (
        typedEvent.pointerType !== "mouse" &&
        pointerMemo.dragIntentSource === "pointer" &&
        pointerMemo.wasDrag
      ) {
        const target =
          pointerMemo.downTarget ??
          deps.ensureTarget(pointerMemo.downTarget, typedEvent);
        if (target && target.type !== "ui") {
          deps.dispatch(typedEvent, {
            type: "dragUpdate",
            target,
            screenPosition: {
              x: typedEvent.clientX,
              y: typedEvent.clientY,
            },
          });
        }
      }
    }

    if (!deps.enableHover) {
      return;
    }

    if (!deps.isCanvas && deps.stopHoverPropagation) {
      stopEventPropagation(event);
    }

    const target = deps.resolveTarget(typedEvent, args, event);
    if (target) {
      deps.dispatch(typedEvent, {
        type: "hover",
        target,
      });
    } else {
      deps.dispatch(typedEvent, {
        type: "hoverEnd",
        target: createFallbackTarget(deps.isCanvas),
      });
    }
  };
