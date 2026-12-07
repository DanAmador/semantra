import type { InteractionTarget } from "@/features/interaction/intents";

export interface PointerMemo {
  downTarget: InteractionTarget | null;
  pointerType: string | null;
  handledContextMenu: boolean;
  wasDrag: boolean;
  dragIntentSource?: "gesture" | "pointer";
  totalDistance: number;
  longPressTimeoutId?: number;
  longPressRafId?: number;
  longPressStartMs?: number;
  /**
   * `longPressCompleted` flips true when the touch long-press timer fires on a
   * node without a prior drag, arming release-in-place → explore or drag-off →
   * path gizmo. `pathGestureActive` flips true once the path gizmo takes over,
   * so drag handlers suppress node-drag dispatch.
   */
  longPressCompleted?: boolean;
  pathGestureActive?: boolean;
  lastEvent: PointerEvent | null;
}

export const createPointerMemo = (
  target: InteractionTarget | null,
  event: PointerEvent
): PointerMemo => ({
  downTarget: target,
  pointerType: event.pointerType ?? null,
  handledContextMenu: false,
  wasDrag: false,
  totalDistance: 0,
  lastEvent: event,
});

export const clearLongPress = (memo: PointerMemo | undefined) => {
  if (memo?.longPressTimeoutId != null) {
    window.clearTimeout(memo.longPressTimeoutId);
    memo.longPressTimeoutId = undefined;
  }
};

export const updatePointerMovement = (
  memo: PointerMemo,
  event: PointerEvent,
  clickMoveThresholdPx: number
): boolean => {
  if (memo.lastEvent) {
    const deltaX = event.clientX - memo.lastEvent.clientX;
    const deltaY = event.clientY - memo.lastEvent.clientY;
    const deltaDistance = Math.hypot(deltaX, deltaY);
    if (deltaDistance > 0) {
      memo.totalDistance += deltaDistance;
      if (!memo.wasDrag && memo.totalDistance > clickMoveThresholdPx) {
        memo.wasDrag = true;
        memo.lastEvent = event;
        return true;
      }
    }
  }
  memo.lastEvent = event;
  return false;
};
