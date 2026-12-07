import type { PointerId } from "@/features/interaction/intents";

interface ModifierState {
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
  meta: boolean;
}

interface PointerEventLike {
  pointerId?: number;
  pointerType?: string;
}

const timestampNow = () => Date.now();

const modifiersFromEvent = (event: {
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}): ModifierState => ({
  shift: event.shiftKey,
  ctrl: event.ctrlKey,
  alt: event.altKey,
  meta: event.metaKey,
});

const pointerIdFromKeyboard = (): PointerId => ({
  id: 0,
  source: "keyboard",
});

export const pointerIdFromPointerEvent = (
  event: PointerEventLike | MouseEvent
): PointerId => {
  const pointerType = (event as PointerEventLike).pointerType;
  const source =
    pointerType === "pen"
      ? "pen"
      : pointerType === "touch"
      ? "touch"
      : pointerType === "mouse"
      ? "mouse"
      : event instanceof MouseEvent
      ? "mouse"
      : "touch";

  return {
    // MouseEvent (click/contextmenu) may not carry pointerId; keep it stable.
    id: (event as PointerEventLike).pointerId ?? (source === "mouse" ? 1 : 0),
    source,
  };
};

export const extractEventFields = (
  event: PointerEvent | MouseEvent | KeyboardEvent
): {
  pointer: PointerId;
  timestamp: number;
  modifiers: ModifierState;
} => {
  const timestamp = timestampNow();
  const modifiers = modifiersFromEvent(event);

  let pointer: PointerId;
  if (event instanceof KeyboardEvent) {
    pointer = pointerIdFromKeyboard();
  } else {
    pointer = pointerIdFromPointerEvent(event);
  }

  return { pointer, timestamp, modifiers };
};
