/**
 * Proactive per-host request pacer layered over `backoffGate`: a global concurrency
 * cap, minimum spacing between request starts, and jitter, to kill the 429
 * thundering-herd sawtooth. Unconfigured hosts default to no-op.
 */

import * as backoffGate from "./backoffGate";

/** Per-host pacing limits. */
export interface HostLimit {
  /** Max concurrent in-flight requests to this host. */
  concurrency: number;
  /** Minimum ms between successive request *starts* for this host. */
  minIntervalMs: number;
  /** Max extra random ms added to the interval on each start, to de-sync herds. */
  jitterMs: number;
}

/** Default for any host never passed to {@link configureHost}: unbounded and unspaced. */
const NO_OP_LIMIT: HostLimit = {
  concurrency: Number.POSITIVE_INFINITY,
  minIntervalMs: 0,
  jitterMs: 0,
};

/** A parked caller awaiting its turn to start a request to a host. */
interface Waiter {
  /** Resolve `acquire`'s promise with the caller's `release` fn. */
  resolve: (release: () => void) => void;
  /** Reject `acquire`'s promise (only ever with an abort reason). */
  reject: (reason: unknown) => void;
  /** The caller's signal, if any — removed from the queue if it aborts. */
  signal: AbortSignal | undefined;
  /** Abort listener, detached the moment the waiter starts (so it never fires late). */
  onAbort: (() => void) | undefined;
}

/** Mutable per-host runtime: in-flight count, pacing clock, FIFO queue, pump timer. */
interface HostRuntime {
  /** Requests currently between `resolve(release)` and `release()`. */
  inFlight: number;
  /** Wall-clock ms at/after which the next request may start; `-Infinity` initially. */
  nextStartTs: number;
  /** FIFO queue of parked waiters. */
  queue: Waiter[];
  /** The single pending pump timer for this host, or `null`. Never leaked. */
  timer: ReturnType<typeof setTimeout> | null;
}

/** Injectable clock (defaults to {@link Date.now}); swapped in tests. */
let now: () => number = () => Date.now();
/** Injectable rng for jitter (defaults to {@link Math.random}); swapped in tests. */
let random: () => number = () => Math.random();

/** Host key → configured limit. Absent keys fall back to {@link NO_OP_LIMIT}. */
const limits = new Map<string, HostLimit>();
/** Host key → live runtime state. */
const runtimes = new Map<string, HostRuntime>();

const getLimit = (host: string): HostLimit => limits.get(host) ?? NO_OP_LIMIT;

const getRuntime = (host: string): HostRuntime => {
  let runtime = runtimes.get(host);
  if (!runtime) {
    runtime = {
      inFlight: 0,
      nextStartTs: Number.NEGATIVE_INFINITY,
      queue: [],
      timer: null,
    };
    runtimes.set(host, runtime);
  }
  return runtime;
};

/**
 * Register (or replace) a host's pacing limit. Idempotent; safe to call at module
 * load. Hosts never configured stay a no-op.
 */
export const configureHost = (host: string, limit: HostLimit): void => {
  // Clamp concurrency to >= 1: a stored 0 would deadlock `pump` with no re-pump trigger.
  limits.set(host, { ...limit, concurrency: Math.max(1, limit.concurrency) });
};

/**
 * Prefer the signal's own `reason`; fall back to a standard AbortError so callers
 * always reject with something whose `name === "AbortError"`.
 */
const abortReason = (signal?: AbortSignal): unknown =>
  signal?.reason ?? new DOMException("Aborted", "AbortError");

const removeFromQueue = (runtime: HostRuntime, waiter: Waiter): boolean => {
  const index = runtime.queue.indexOf(waiter);
  if (index === -1) return false;
  runtime.queue.splice(index, 1);
  return true;
};

/** Schedule (or reschedule) the host's single pump timer to fire in `delayMs`. */
const scheduleTimer = (host: string, runtime: HostRuntime, delayMs: number): void => {
  runtime.timer = setTimeout(() => {
    runtime.timer = null;
    pump(host);
  }, Math.max(0, delayMs));
};

/** Transition the head waiter to "started": claim a slot, detach abort, hand back `release`. */
const startWaiter = (host: string, runtime: HostRuntime, waiter: Waiter): void => {
  if (waiter.signal && waiter.onAbort) {
    // Detach BEFORE resolving so a later abort of an in-flight caller never fires
    // this waiter's queue-removal/reject path.
    waiter.signal.removeEventListener("abort", waiter.onAbort);
  }

  const limit = getLimit(host);
  runtime.inFlight += 1;
  const jitter = limit.jitterMs > 0 ? random() * limit.jitterMs : 0;
  runtime.nextStartTs = now() + limit.minIntervalMs + jitter;

  let released = false;
  const release = (): void => {
    if (released) return; // idempotent: a double-release must not free two slots
    released = true;
    runtime.inFlight -= 1;
    pump(host); // a freed slot may let the next FIFO waiter start
  };

  waiter.resolve(release);
};

/**
 * Drain the head of a host's queue as far as the limits allow, scheduling a single
 * re-pump timer if only blocked by time (cooldown/min-interval); blocked purely by
 * concurrency means no timer, since a `release` will re-pump. Idempotent.
 */
const pump = (host: string): void => {
  const runtime = getRuntime(host);

  if (runtime.timer !== null) {
    clearTimeout(runtime.timer);
    runtime.timer = null;
  }

  while (runtime.queue.length > 0) {
    const limit = getLimit(host);

    // (a) concurrency — a release will re-pump, so no timer needed here.
    if (runtime.inFlight >= limit.concurrency) return;

    // (b) active backoffGate cooldown — re-checked at EVERY start attempt so a
    // freshly-reported cooldown still blocks the herd. Wait out the remainder.
    const cooldown = backoffGate.getState(host);
    if (cooldown) {
      const remaining = cooldown.untilTs - now();
      if (remaining > 0) {
        scheduleTimer(host, runtime, remaining);
        return;
      }
    }

    // (c) min-interval + jitter (baked into nextStartTs at the previous start).
    const wait = runtime.nextStartTs - now();
    if (wait > 0) {
      scheduleTimer(host, runtime, wait);
      return;
    }

    // Eligible: start the head waiter (FIFO), then loop for the next one.
    const waiter = runtime.queue.shift()!;
    startWaiter(host, runtime, waiter);
  }
};

/**
 * Acquire a start slot for `host`, resolving with a `release` fn once cleared to
 * send (FIFO within a host). Rejects only if `signal` is/becomes aborted; an
 * aborted-while-queued waiter is removed cleanly with no slot claimed.
 */
export const acquire = (host: string, signal?: AbortSignal): Promise<() => void> => {
  if (signal?.aborted) {
    return Promise.reject(abortReason(signal));
  }

  return new Promise<() => void>((resolve, reject) => {
    const runtime = getRuntime(host);
    const waiter: Waiter = { resolve, reject, signal, onAbort: undefined };

    if (signal) {
      const onAbort = (): void => {
        // Only act if still queued; once started, the listener was detached.
        if (removeFromQueue(runtime, waiter)) {
          waiter.reject(abortReason(signal));
          // Re-pump: the pending timer may have targeted this now-gone waiter.
          pump(host);
        }
      };
      waiter.onAbort = onAbort;
      signal.addEventListener("abort", onAbort, { once: true });
    }

    runtime.queue.push(waiter);
    pump(host);
  });
};

/** Test-only: override the jitter rng so de-sync is deterministic. */
export const __setRandomForTest = (fn: () => number): void => {
  random = fn;
};

/** Test-only: restore the real {@link Math.random}. */
export const __resetRandomForTest = (): void => {
  random = () => Math.random();
};

/** Test-only: clear all host configs and runtime state (queues, timers, in-flight counts). */
export const __resetSchedulerForTest = (): void => {
  for (const runtime of runtimes.values()) {
    if (runtime.timer !== null) {
      clearTimeout(runtime.timer);
      runtime.timer = null;
    }
    runtime.queue.length = 0;
  }
  runtimes.clear();
  limits.clear();
};
