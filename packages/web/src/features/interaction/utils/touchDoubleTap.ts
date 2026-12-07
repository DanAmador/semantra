/**
 * Double-tap on a touch screen, the finger's double-click: on a node it flies to the node, on
 * empty canvas it fits the graph, as a double-click does with a mouse.
 *
 * iOS Safari fires no `dblclick` for two taps on the canvas (its `touch-action: none` takes the
 * double-tap gesture away), and the double-click handler reads the node under the cursor from
 * the hover pass, which a finger never runs. So the taps are counted here instead: the node's
 * click and the canvas's miss each report theirs, since each knows what it landed on.
 */

/** The second tap must come this soon after the first, in ms... */
export const DOUBLE_TAP_MS = 350;
/** ...and this close to it, in CSS pixels: a fingertip is not a cursor. */
export const DOUBLE_TAP_SLOP_PX = 32;
/** A double-tap stops a `dblclick` the browser may still send for it from acting twice. */
const DBLCLICK_ECHO_MS = 600;

let lastPointerType: string | null = null;
let lastTap: { time: number; x: number; y: number } | null = null;
let lastDoubleTapAt = Number.NEGATIVE_INFINITY;

/** The pointer that pressed last; the canvas's `pointerdown` reports it. */
export const notePointerDown = (pointerType: string): void => {
  lastPointerType = pointerType;
};

/** Whether the last press on the canvas was a finger. */
export const lastPressWasTouch = (): boolean => lastPointerType === "touch";

/**
 * Counts a tap (a press and release without a drag) at a point on the canvas. True when it is
 * the second of a double-tap; the pair is then used up, so a third tap starts over.
 */
export const registerTap = (x: number, y: number, now: number = performance.now()): boolean => {
  if (!lastPressWasTouch()) {
    lastTap = null;
    return false;
  }
  const previous = lastTap;
  if (
    previous &&
    now - previous.time <= DOUBLE_TAP_MS &&
    Math.hypot(x - previous.x, y - previous.y) <= DOUBLE_TAP_SLOP_PX
  ) {
    lastTap = null;
    lastDoubleTapAt = now;
    return true;
  }
  lastTap = { time: now, x, y };
  return false;
};

/** Whether a `dblclick` arriving now is the browser's echo of a double-tap already handled. */
export const isDoubleTapEcho = (now: number = performance.now()): boolean =>
  lastPressWasTouch() || now - lastDoubleTapAt < DBLCLICK_ECHO_MS;

/** Test seam: forget every press and tap. */
export const resetTouchDoubleTap = (): void => {
  lastPointerType = null;
  lastTap = null;
  lastDoubleTapAt = Number.NEGATIVE_INFINITY;
};
