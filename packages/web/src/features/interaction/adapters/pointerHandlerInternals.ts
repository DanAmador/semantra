import { useGestureStore } from "@/features/interaction/gesture/gestureStore";
import {
  clearLongPress,
  type PointerMemo,

  getNativeEvent,
  stopPointerInputPropagation,
  type PointerInputEvent} from "@/features/interaction/utils";

type PointerCaptureTarget = EventTarget & {
  setPointerCapture?: (id: number) => void;
  releasePointerCapture?: (id: number) => void;
};

const resolveEventTarget = (event: PointerInputEvent): PointerCaptureTarget | null => {
  const nativeEvent = getNativeEvent(event);
  if (nativeEvent instanceof Event) {
    return nativeEvent.target as PointerCaptureTarget | null;
  }
  return null;
};

export const stopEventPropagation = (event: PointerInputEvent) => {
  stopPointerInputPropagation(event);
};

export const tryCapturePointer = (event: PointerInputEvent, pointerId: number) => {
  const element = resolveEventTarget(event);
  if (element?.setPointerCapture) {
    element.setPointerCapture(pointerId);
  }
};

export const tryReleasePointer = (event: PointerInputEvent, pointerId: number) => {
  const element = resolveEventTarget(event);
  if (element?.releasePointerCapture) {
    element.releasePointerCapture(pointerId);
  }
};

export const isDragAllowedForPointer = (
  event: PointerEvent,
  dragPointerButtons?: number | number[]
) => {
  if (event.pointerType !== "mouse") {
    return true;
  }
  if (dragPointerButtons == null) {
    return true;
  }

  const allowedButtons = Array.isArray(dragPointerButtons)
    ? dragPointerButtons
    : [dragPointerButtons];

  if (typeof event.buttons === "number" && event.buttons !== 0) {
    return allowedButtons.some((mask) => (event.buttons & mask) === mask);
  }

  if (typeof event.button === "number") {
    const buttonMask =
      event.button === 0 ? 1 : event.button === 2 ? 2 : event.button === 1 ? 4 : 0;
    if (buttonMask === 0) {
      return false;
    }
    return allowedButtons.includes(buttonMask);
  }

  return true;
};

export const startLongPressIndicator = (
  memo: PointerMemo,
  pointerId: number,
  durationMs: number
) => {
  const start = performance.now();
  memo.longPressStartMs = start;

  const updateIndicator = (now: number) => {
    if (memo.handledContextMenu || memo.wasDrag) {
      return;
    }
    const elapsed = now - (memo.longPressStartMs ?? start);
    const progress = Math.min(1, Math.max(0, elapsed / durationMs));
    const lastEvent = memo.lastEvent;
    if (lastEvent) {
      useGestureStore.getState().setLongPressIndicator(pointerId, {
        progress,
        position: { x: lastEvent.clientX, y: lastEvent.clientY },
        timestamp: Date.now(),
        source: (lastEvent.pointerType ?? "touch") as "mouse" | "touch" | "pen",
      });
    }

    if (progress < 1) {
      memo.longPressRafId = window.requestAnimationFrame(updateIndicator);
    }
  };

  memo.longPressRafId = window.requestAnimationFrame(updateIndicator);
};

export const clearLongPressIndicator = (memo: PointerMemo, pointerId?: number) => {
  clearLongPress(memo);
  if (memo.longPressRafId != null) {
    window.cancelAnimationFrame(memo.longPressRafId);
    memo.longPressRafId = undefined;
  }
  if (pointerId != null) {
    useGestureStore.getState().clearLongPressIndicator(pointerId);
  }
};

export const createFallbackTarget = (isCanvas: boolean) =>
  ({ type: isCanvas ? "canvas" : "ui", id: null } as const);

/** How far, in CSS px, a finger may drift and still be holding still for a long-press. */
export const LONG_PRESS_SLOP_PX = 10;

/**
 * Watches a finger's pending long-press for what breaks it: the finger moving past
 * `LONG_PRESS_SLOP_PX`, or another finger coming down (a pinch). R3F hands a node no moves for
 * a finger, so the node's own handlers never saw either, and a pinch that began on a node
 * completed its long-press half a second in. Watched on the window; `onBreak` runs at most once.
 * Returns the watch's stop, also run on its own when the finger lifts.
 */
export const watchLongPressBreak = (
  pointerId: number,
  from: { x: number; y: number },
  onBreak: () => void,
): (() => void) => {
  const stop = () => {
    window.removeEventListener("pointermove", onMove, true);
    window.removeEventListener("pointerdown", onDown, true);
    window.removeEventListener("pointerup", onEnd, true);
    window.removeEventListener("pointercancel", onEnd, true);
  };
  const breakOff = () => {
    stop();
    onBreak();
  };
  const onMove = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    if (Math.hypot(event.clientX - from.x, event.clientY - from.y) > LONG_PRESS_SLOP_PX) breakOff();
  };
  const onDown = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) breakOff();
  };
  const onEnd = (event: PointerEvent) => {
    if (event.pointerId === pointerId) stop();
  };
  window.addEventListener("pointermove", onMove, true);
  window.addEventListener("pointerdown", onDown, true);
  window.addEventListener("pointerup", onEnd, true);
  window.addEventListener("pointercancel", onEnd, true);
  return stop;
};
