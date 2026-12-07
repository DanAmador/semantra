import type { ThreeEvent } from "@react-three/fiber";

export type PointerArg = object | string | number | boolean | null | undefined;
export type PointerArgs = PointerArg[];

type PointerDomEvent = PointerEvent | MouseEvent;
type PointerGestureFallbackEvent = PointerEvent | MouseEvent | KeyboardEvent | TouchEvent;
export type PointerR3FEvent = ThreeEvent<PointerEvent> | ThreeEvent<MouseEvent>;
export type PointerInputEvent =
  | PointerR3FEvent
  | PointerGestureFallbackEvent
  | null
  | undefined;

export const isR3FPointerEvent = (event: PointerInputEvent): event is PointerR3FEvent =>
  !!event &&
  typeof event === "object" &&
  "nativeEvent" in event &&
  "ray" in event;

const hasStopPropagation = (
  event: PointerInputEvent
): event is PointerInputEvent & { stopPropagation: () => void } =>
  !!event &&
  typeof event === "object" &&
  "stopPropagation" in event &&
  typeof event.stopPropagation === "function";

const getTouchPoint = (event: TouchEvent): Touch | null =>
  event.changedTouches[0] ?? event.touches[0] ?? null;

const isTouchEvent = (event: PointerInputEvent): event is TouchEvent =>
  typeof TouchEvent !== "undefined" && event instanceof TouchEvent;

const toNativeEvent = (event: PointerInputEvent): PointerDomEvent | null => {
  if (!event) return null;
  if (event instanceof PointerEvent || event instanceof MouseEvent) {
    return event;
  }
  if (isR3FPointerEvent(event)) {
    return event.nativeEvent;
  }
  return null;
};

export const asPointerEvent = (event: PointerInputEvent): PointerEvent | null => {
  const nativeEvent = toNativeEvent(event);
  if (nativeEvent instanceof PointerEvent) {
    return nativeEvent;
  }
  if (nativeEvent instanceof MouseEvent) {
    return nativeEvent as PointerEvent;
  }
  if (isTouchEvent(event)) {
    const touch = getTouchPoint(event);
    if (!touch) {
      return null;
    }

    const isReleaseEvent =
      event.type === "touchend" || event.type === "touchcancel";

    return {
      pointerId: touch.identifier,
      pointerType: "touch",
      isPrimary: event.touches.length <= 1,
      button: 0,
      buttons: isReleaseEvent ? 0 : 1,
      clientX: touch.clientX,
      clientY: touch.clientY,
      pageX: touch.pageX,
      pageY: touch.pageY,
      screenX: touch.screenX,
      screenY: touch.screenY,
      target: touch.target,
      currentTarget: event.currentTarget,
      shiftKey: event.shiftKey,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      metaKey: event.metaKey,
      timeStamp: event.timeStamp,
      preventDefault: () => event.preventDefault(),
      stopPropagation: () => event.stopPropagation(),
    } as PointerEvent;
  }
  return null;
};

export const getNativeEvent = (event: PointerInputEvent): PointerDomEvent | null =>
  toNativeEvent(event);

export const stopPointerInputPropagation = (event: PointerInputEvent): void => {
  if (hasStopPropagation(event)) {
    event.stopPropagation();
  }

  const nativeEvent = getNativeEvent(event);
  if (nativeEvent && nativeEvent !== event) {
    nativeEvent.stopPropagation();
  }
};
