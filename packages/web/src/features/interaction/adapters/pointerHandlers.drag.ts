import { beginNodePathGesture } from "@/features/interaction/adapters/longPressGrammar";
import {
  clearLongPressIndicator,
  createFallbackTarget,
  isDragAllowedForPointer,
} from "@/features/interaction/adapters/pointerHandlerInternals";
import type {
  PointerEventHandlerArgs,
  PointerHandlerDeps,
} from "@/features/interaction/adapters/pointerHandlerTypes";
import { asPointerEvent } from "@/features/interaction/utils";

export const createOnDragStartHandler =
  (deps: PointerHandlerDeps) =>
  ({ event, args, initial }: PointerEventHandlerArgs) => {
    const typedEvent = asPointerEvent(event);
    if (!typedEvent) {
      return undefined;
    }
    if (!isDragAllowedForPointer(typedEvent, deps.dragPointerButtons)) {
      return deps.getPointerMemoForEvent(typedEvent).pointerMemo;
    }

    const { pointerMemo, pointerId } = deps.getPointerMemoForEvent(typedEvent);
    if (pointerMemo.dragIntentSource === "pointer") {
      return pointerMemo;
    }

    // Branch (b): a completed node long-press that now drags off hands the
    // gesture to the interactive path gizmo, suppressing node dragStart so
    // NodeDragHandler never engages.
    if (
      !deps.isCanvas &&
      pointerMemo.longPressCompleted &&
      !pointerMemo.pathGestureActive
    ) {
      const startNodeId = pointerMemo.downTarget?.id;
      if (typeof startNodeId === "string") {
        pointerMemo.lastEvent = typedEvent;
        pointerMemo.wasDrag = true;
        pointerMemo.dragIntentSource = "gesture";
        pointerMemo.pathGestureActive = true;
        clearLongPressIndicator(pointerMemo, pointerId.id);
        beginNodePathGesture(startNodeId, pointerId.id);
        return pointerMemo;
      }
    }

    pointerMemo.lastEvent = typedEvent;
    pointerMemo.wasDrag = true;
    pointerMemo.dragIntentSource = "gesture";
    clearLongPressIndicator(pointerMemo, pointerId.id);

    // A node drag moves the node the pointer went down on (#109). The drag is
    // recognised a few pixels on, and a fast grab can cross another node by
    // then: reading the target there picked that one up instead.
    const target =
      deps.isCanvas || !pointerMemo.downTarget ? deps.resolveTarget(typedEvent, args, event) : null;
    pointerMemo.downTarget = target ?? pointerMemo.downTarget;
    if (pointerMemo.downTarget) {
      const worldAnchor = pointerMemo.downTarget.worldPosition ?? {
        x: 0,
        y: 0,
        z: 0,
      };
      deps.dispatch(typedEvent, {
        type: "dragStart",
        target: pointerMemo.downTarget,
        worldAnchor,
        screenPosition: {
          x: typedEvent.clientX,
          y: typedEvent.clientY,
        },
        // The drag is recognised a few pixels past where the pointer went down;
        // a dragged node anchors there, so it stays under the cursor.
        ...(initial ? { originScreenPosition: { x: initial[0], y: initial[1] } } : {}),
      });
    }

    return pointerMemo;
  };

export const createOnDragHandler =
  (deps: PointerHandlerDeps) =>
  ({ event }: PointerEventHandlerArgs) => {
    const typedEvent = asPointerEvent(event);
    if (!typedEvent) {
      return undefined;
    }
    if (!isDragAllowedForPointer(typedEvent, deps.dragPointerButtons)) {
      return deps.getPointerMemoForEvent(typedEvent).pointerMemo;
    }

    const { pointerMemo, pointerId } = deps.getPointerMemoForEvent(typedEvent);
    if (pointerMemo.dragIntentSource === "pointer") {
      return pointerMemo;
    }

    // Branch (b): while the path gizmo owns the gesture, don't emit node
    // dragUpdate; the rubber-band overlay follows the hovered node itself.
    if (pointerMemo.pathGestureActive) {
      pointerMemo.lastEvent = typedEvent;
      return pointerMemo;
    }

    pointerMemo.lastEvent = typedEvent;
    if (pointerMemo.dragIntentSource !== "gesture") {
      pointerMemo.dragIntentSource = "gesture";
    }
    clearLongPressIndicator(pointerMemo, pointerId.id);

    const target = pointerMemo.downTarget;
    if (target) {
      deps.dispatch(typedEvent, {
        type: "dragUpdate",
        target,
        screenPosition: {
          x: typedEvent.clientX,
          y: typedEvent.clientY,
        },
      });
    }

    return pointerMemo;
  };

export const createOnDragEndHandler =
  (deps: PointerHandlerDeps) =>
  ({ event, args }: PointerEventHandlerArgs) => {
    const typedEvent = asPointerEvent(event);
    if (!typedEvent) {
      return undefined;
    }
    const { pointerMemo, pointerId } = deps.getPointerMemoForEvent(typedEvent);
    clearLongPressIndicator(pointerMemo, pointerId.id);
    pointerMemo.lastEvent = typedEvent;

    // Branch (b): the path gizmo owns release resolution (window pointerup in
    // beginNodePathGesture); suppress the node dragEnd dispatch here.
    if (pointerMemo.pathGestureActive) {
      return pointerMemo;
    }

    const target =
      deps.resolveTarget(typedEvent, args, event) ??
      pointerMemo.downTarget ??
      createFallbackTarget(deps.isCanvas);

    if (pointerMemo.wasDrag) {
      deps.dispatch(typedEvent, {
        type: "dragEnd",
        target,
      });
    }

    deps.pointerSummaryRef.current.delete(pointerId.id);
    return pointerMemo;
  };
