/**
 * Thin resiliency wrapper around WDQS (the SPARQL query service) fetches.
 *
 * WDQS throttles per-IP and, on heavy queries, already 502/504s under load. On a
 * traffic-spike day every visitor would otherwise see a raw failure toast on the
 * demo's centerpiece. This wrapper gives WDQS callers ({@link "./sparql"} query
 * builders, `wikidataPathfinder`'s frontier expansion) one retry on 429/503 (honoring
 * `Retry-After`, capped) and typed, user-ready errors for the unrecoverable cases —
 * so the message that reaches the toast is actionable, not a raw HTTP status.
 *
 * Deliberately scoped to WDQS only: the wbgetentities/REST calls (label/description
 * lookups) are a different service with different rate-limit characteristics and are
 * NOT routed through this wrapper.
 *
 * Cross-caller coordination: this wrapper routes every request through the global
 * per-host {@link requestScheduler}, which layers proactive pacing (≤2 concurrent
 * WDQS requests, ≥300ms + jitter between starts) over the shared {@link backoffGate}
 * cooldowns. Before dispatching, `acquire` waits out any cooldown another WDQS caller
 * already learned about; on throttle/unavailable this wrapper still reports the
 * cooldown so sibling callers park too. A lone caller's retry-once semantics,
 * ≤{@link MAX_RETRY_AFTER_SECONDS}s cap, and typed throws are unchanged.
 */

import * as backoffGate from "@/shared/api/backoffGate";
import { sendRequest } from "@/shared/api/network";
import * as requestScheduler from "@/shared/api/requestScheduler";
import { abortErrorOf } from "@/shared/lib/abortError";
import { clearTimeout, setTimeout } from "@/shared/lib/timers";

/** Thrown when WDQS rate-limits us twice in a row (429/503, retried once, still failing). */
export class WdqsThrottledError extends Error {
  constructor() {
    super("Wikidata is rate-limiting requests right now. Wait a moment and retry.");
    this.name = "WdqsThrottledError";
  }
}

/** Thrown when WDQS itself is overloaded (502/504) — retrying immediately won't help. */
export class WdqsUnavailableError extends Error {
  constructor() {
    super("Wikidata's query service is overloaded. Try a shallower query or retry shortly.");
    this.name = "WdqsUnavailableError";
  }
}

/**
 * Stable host key for the WDQS endpoint, shared across all WDQS callers via the
 * {@link backoffGate}. Derived from the canonical SPARQL base URL so it tracks the
 * endpoint if it ever moves.
 */
export const WDQS_HOST = new URL("https://query.wikidata.org/sparql").host;

/**
 * WDQS tolerates a little parallelism but throttles per-IP under bursts: cap at 2
 * concurrent and space starts by ≥300ms + jitter so a herd de-syncs on resume.
 */
requestScheduler.configureHost(WDQS_HOST, {
  concurrency: 2,
  minIntervalMs: 300,
  jitterMs: 200,
});

/** Hard cap on the backoff wait, regardless of what `Retry-After` requests. */
const MAX_RETRY_AFTER_SECONDS = 10;

/** Used when the throttled response has no (or an unparseable) `Retry-After` header. */
const DEFAULT_RETRY_AFTER_SECONDS = 2;

const parseRetryAfterSeconds = (header: string | null): number => {
  if (!header) return DEFAULT_RETRY_AFTER_SECONDS;
  const seconds = Number(header);
  if (!Number.isFinite(seconds) || seconds < 0) return DEFAULT_RETRY_AFTER_SECONDS;
  return Math.min(seconds, MAX_RETRY_AFTER_SECONDS);
};

/**
 * Waits `ms` milliseconds, honoring `signal`: if the signal aborts (now or during
 * the wait), the returned promise rejects immediately with the signal's abort
 * reason rather than resolving on a bare, abort-blind `setTimeout`.
 */
const delay = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortErrorOf(signal));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortErrorOf(signal));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

const isThrottled = (status: number): boolean => status === 429 || status === 503;
const isUpstreamUnavailable = (status: number): boolean => status === 502 || status === 504;

/**
 * Fetch wrapper for WDQS requests only. On 429/503 it waits once (per
 * `Retry-After`, capped at {@link MAX_RETRY_AFTER_SECONDS}s) and retries once; a
 * second throttled response throws {@link WdqsThrottledError}. On 502/504 it throws
 * {@link WdqsUnavailableError} immediately (retrying an overloaded backend
 * immediately doesn't help). All other non-ok responses keep the prior generic
 * throw behavior, unchanged.
 */
export const wdqsFetch = async (
  url: string | URL,
  init?: RequestInit
): Promise<Response> => {
  // Pace: wait for a global WDQS slot (cooldown + concurrency + interval) on the
  // caller's signal, then run the whole request body under `finally release()` so
  // the slot is freed on every exit — success, retry-throttle, or typed throw.
  const release = await requestScheduler.acquire(WDQS_HOST, init?.signal ?? undefined);
  try {
    const response = await sendRequest(url, init);
    if (response.ok) return response;

    if (isUpstreamUnavailable(response.status)) {
      // Publish a cooldown so sibling callers don't immediately re-hammer an
      // overloaded backend. A lone caller has already thrown by the time this matters.
      backoffGate.report(WDQS_HOST, DEFAULT_RETRY_AFTER_SECONDS * 1000, "503");
      throw new WdqsUnavailableError();
    }

    if (isThrottled(response.status)) {
      const waitSeconds = parseRetryAfterSeconds(response.headers.get("Retry-After"));
      backoffGate.report(WDQS_HOST, waitSeconds * 1000, "429");
      await delay(waitSeconds * 1000, init?.signal ?? undefined);

      const retryResponse = await sendRequest(url, init);
      if (retryResponse.ok) return retryResponse;

      if (isThrottled(retryResponse.status)) {
        const retryWaitSeconds = parseRetryAfterSeconds(
          retryResponse.headers.get("Retry-After")
        );
        backoffGate.report(WDQS_HOST, retryWaitSeconds * 1000, "429");
        throw new WdqsThrottledError();
      }
      if (isUpstreamUnavailable(retryResponse.status)) {
        backoffGate.report(WDQS_HOST, DEFAULT_RETRY_AFTER_SECONDS * 1000, "503");
        throw new WdqsUnavailableError();
      }
      throw new Error(`Wikidata query failed (${retryResponse.status}).`);
    }

    throw new Error(`Wikidata query failed (${response.status}).`);
  } finally {
    release();
  }
};
