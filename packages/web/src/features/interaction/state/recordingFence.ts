/**
 * The undo history's fence (#74), as a leaf module: a write run inside {@link withRecordingFenced}
 * is never recorded as a step. `queryHistoryStore.ts` reads {@link isRecordingFenced} and hands in
 * its flush, so whatever was pending is recorded as its own step before the fence opens. Kept
 * apart from the history store so a caller (a Capture's copy mint, `blockRecapture.ts`) can fence
 * a write without importing the store and everything it subscribes to.
 */

let depth = 0;
let flushPending: () => void = () => {};

/** Whether a fenced write is running now. */
export const isRecordingFenced = (): boolean => depth > 0;

/** The history store's flush, run before every fence opens. */
export const setFlushBeforeFence = (flush: () => void): void => {
  flushPending = flush;
};

/**
 * Runs `write` without recording it: how the replay keeps out of its own history, and how a
 * Capture mints the Group by's copy (`captureBlockFromScene`): the Block goes into the sequence
 * store, which undo does not track, so an undo step for the copy alone would leave the Block
 * naming nothing. Any change still pending is recorded first, as its own step.
 */
export const withRecordingFenced = <T>(write: () => T): T => {
  flushPending();
  depth += 1;
  try {
    return write();
  } finally {
    depth -= 1;
  }
};

/**
 * How a change writes: kept out of the history when nobody asked for it (`automatic`), as it is when
 * they did. A fence ends with the call, so each write goes through it, not the work around an `await`.
 */
export const writeAs = (automatic: boolean | undefined): (<T>(write: () => T) => T) =>
  automatic ? withRecordingFenced : (write) => write();

/** Test-only: close any fence a failed test left open. */
export const __resetRecordingFenceForTest = (): void => {
  depth = 0;
};
