/**
 * Injectable wall-clock + macrotask scheduler seam.
 *
 * Physics-adjacent subsystems (localized tugs, origin-align impulses, cluster
 * kicks) gate state transitions on elapsed time. Reading `Date.now()` and calling
 * `setTimeout` directly makes those transitions depend on wall-clock pacing, which
 * is exactly the non-determinism we want to be able to control: a deterministic
 * driver (record/replay, headless settle, tests) can swap the clock so the same
 * inputs produce the same transitions.
 *
 * Defaults are the real browser clock and scheduler, so production behaviour is
 * unchanged. Tests (or a deterministic driver) override via {@link __setClockForTest}.
 * Naming mirrors the existing seam in `shared/api/backoffGate.ts`.
 */

import { clearTimeout, setTimeout } from "./timers";

export type TimerHandle = ReturnType<typeof setTimeout>;

let nowFn: () => number = () => Date.now();
let scheduleFn: (callback: () => void, delayMs: number) => TimerHandle = (
  callback,
  delayMs,
) => setTimeout(callback, delayMs);
let cancelFn: (handle: TimerHandle) => void = (handle) => clearTimeout(handle);

/** Current time in ms. Swap in tests to make time-gated transitions deterministic. */
export const now = (): number => nowFn();

/** Schedule `callback` after `delayMs`; returns a handle for {@link cancelScheduled}. */
export const schedule = (callback: () => void, delayMs: number): TimerHandle =>
  scheduleFn(callback, delayMs);

/** Cancel a pending {@link schedule}. Safe to call with an already-fired handle. */
export const cancelScheduled = (handle: TimerHandle): void => {
  cancelFn(handle);
};

/** Partial clock override; unspecified members keep their current implementation. */
export interface ClockOverride {
  now?: () => number;
  schedule?: (callback: () => void, delayMs: number) => TimerHandle;
  cancel?: (handle: TimerHandle) => void;
}

/**
 * Test-only: override the clock and/or scheduler so time-gated code is deterministic.
 * @lintignore Test seam, imported only by test files.
 */
export const __setClockForTest = (override: ClockOverride): void => {
  if (override.now) nowFn = override.now;
  if (override.schedule) scheduleFn = override.schedule;
  if (override.cancel) cancelFn = override.cancel;
};

/**
 * Test-only: restore the real browser clock and scheduler.
 * @lintignore Test seam, imported only by test files.
 */
export const __resetClockForTest = (): void => {
  nowFn = () => Date.now();
  scheduleFn = (callback, delayMs) => setTimeout(callback, delayMs);
  cancelFn = (handle) => clearTimeout(handle);
};
