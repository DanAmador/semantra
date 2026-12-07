/**
 * Shared per-host backoff coordinator: every caller to a host shares ONE cooldown,
 * so a {@link report} from any caller parks every other {@link waitFor} caller
 * until it clears. Serializes initiation only; no queue or priority tracking.
 */

/** Cooldown state for a single host, or absent when the host is clear. */
export interface BackoffState {
  /** Wall-clock timestamp (ms) at/after which the host is clear again. */
  untilTs: number;
  /** Short tag describing why the cooldown was set (e.g. "429", "503"). */
  reason: string;
}

/** Injectable clock, swapped in tests via {@link __setNowForTest}. */
let now: () => number = () => Date.now();

/** Host key → active cooldown. Absent keys (and expired ones) mean "clear". */
const states = new Map<string, BackoffState>();

/** UI subscribers, notified whenever a host's cooldown is set or extended. */
const listeners = new Set<() => void>();

const notify = (): void => {
  for (const listener of listeners) listener();
};

/** Record that `host` asked us to back off. Never shortens an existing cooldown. */
export const report = (host: string, retryAfterMs: number, reason: string): void => {
  const untilTs = now() + Math.max(0, retryAfterMs);
  const existing = states.get(host);
  if (existing && existing.untilTs >= untilTs) {
    return;
  }
  states.set(host, { untilTs, reason });
  notify();
};

/**
 * Resolve once `host` is clear, or after the remaining cooldown elapses. Rejects
 * with the signal's abort reason if `signal` aborts, leaving no dangling timer.
 */
export const waitFor = (host: string, signal?: AbortSignal): Promise<void> => {
  const state = states.get(host);
  const remaining = state ? state.untilTs - now() : 0;

  if (remaining <= 0) {
    if (signal?.aborted) {
      return Promise.reject(abortReason(signal));
    }
    return Promise.resolve();
  }

  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortReason(signal));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, remaining);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortReason(signal));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
};

/** Current cooldown for `host`, or `null` when it is clear or the cooldown has expired. */
export const getState = (host: string): BackoffState | null => {
  const state = states.get(host);
  if (!state) return null;
  if (state.untilTs - now() <= 0) return null;
  return state;
};

/** Subscribe to cooldown changes (for UI); returns an unsubscribe fn. */
export const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Prefers the signal's own `reason`; falls back to a standard AbortError. */
const abortReason = (signal?: AbortSignal): unknown =>
  signal?.reason ?? new DOMException("Aborted", "AbortError");

/** Test-only: override the internal clock so cooldowns are deterministic. */
export const __setNowForTest = (fn: () => number): void => {
  now = fn;
};

/** Test-only: restore the real {@link Date.now} clock. */
export const __resetNowForTest = (): void => {
  now = () => Date.now();
};

/** Test-only: clear all host cooldowns so tests start isolated. */
export const clearBackoffGateForTest = (): void => {
  states.clear();
  notify();
};
