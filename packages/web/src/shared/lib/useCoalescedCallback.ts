import { useEffect, useRef } from "react";

import { cancelAnimationFrame, clearTimeout, requestAnimationFrame, setTimeout } from "@/shared/lib/timers";

/** Whether this place draws frames: a page does, the node test runner does not. */
const canDraw = (): boolean => typeof window !== "undefined" && typeof window.requestAnimationFrame === "function";

/**
 * Schedule a callback on the next animation frame, falling back to a macrotask
 * when `requestAnimationFrame` is unavailable (e.g. the node test runner).
 */
const scheduleFrame = (cb: () => void): number => {
  if (canDraw()) {
    return requestAnimationFrame(cb);
  }
  return setTimeout(cb, 0);
};

const cancelFrame = (handle: number): void => {
  if (canDraw()) {
    cancelAnimationFrame(handle);
    return;
  }
  clearTimeout(handle);
};

export interface Coalescer {
  /** Request a run; a burst before the next frame collapses to one invocation. */
  schedule: () => void;
  /** Drop any pending run (call on teardown). */
  cancel: () => void;
}

/**
 * Framework-agnostic core: coalesces a burst of `schedule()` calls into a single trailing run on
 * the next frame. `getCallback` is read at fire time so the latest closure always runs.
 */
export const createCoalescer = (getCallback: () => () => void): Coalescer => {
  let handle: number | null = null;
  return {
    schedule: () => {
      if (handle !== null) return; // already scheduled for this frame
      handle = scheduleFrame(() => {
        handle = null;
        getCallback()();
      });
    },
    cancel: () => {
      if (handle === null) return;
      cancelFrame(handle);
      handle = null;
    },
  };
};

/**
 * Returns a stable function that coalesces a burst of calls into one trailing invocation per
 * frame (e.g. collapsing one `nodeAdded` per row into one recompute). Safe to pass an inline
 * closure since the latest `callback` is read through a ref; any pending frame cancels on unmount.
 */
export const useCoalescedCallback = (callback: () => void): (() => void) => {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  const coalescerRef = useRef<Coalescer | null>(null);
  if (coalescerRef.current === null) {
    coalescerRef.current = createCoalescer(() => callbackRef.current);
  }

  useEffect(() => () => coalescerRef.current?.cancel(), []);

  return coalescerRef.current.schedule;
};
