/**
 * Vector-similarity client for the public Wikidata embedding service. Caching is
 * per-(query, entity) in an IDB store (not per-chunk), so a scene that grows by k nodes
 * fetches exactly k scores; still-missing chunks route through {@link queryClient}.fetchQuery
 * for free cross-call de-duplication. Chunk fetches share a small pool, but the real limiter
 * is the global per-host {@link requestScheduler} (concurrency 1, spaced + jittered, gated by
 * {@link backoffGate}), which turns reactive backoff into proactive pacing so a released herd
 * de-syncs instead of re-bursting into a 429. The fetcher opportunistically harvests each
 * entity's vector into `entityVectorStore` (best-effort; vectors never enter the TanStack
 * cache, only scores do). Non-ok responses surface as typed errors:
 * {@link VectorThrottledError} (429) and {@link VectorUnavailableError} (5xx, after one retry).
 * A throttle is one typed throw with no hidden auto-retry; scores already persisted by
 * completed chunks stay persisted, so a re-run after a throw is a delta fetch.
 */

import { wikimediaHeaders } from "./wikidataConnector/sparql";

import {
  clearVectorMemory,
  getVectors,
  putVectors,
  vectorKey,
} from "@/entities/query/lib/embedding/entityVectorStore";
import {
  getScores,
  putScores,
  scoreKeyPrefix,
} from "@/entities/query/lib/embedding/queryScoreCache";
import * as backoffGate from "@/shared/api/backoffGate";
import { sendRequest } from "@/shared/api/network";
import { queryClient } from "@/shared/api/queryClient";
import { wikidataVectorRootKey, wikidataVectorScoreQueryKey } from "@/shared/api/queryKeys";
import * as requestScheduler from "@/shared/api/requestScheduler";
import { abortErrorOf } from "@/shared/lib/abortError";
import { normalizeForCompare } from "@/shared/lib/formatting";
import { clearTimeout, setTimeout } from "@/shared/lib/timers";


const VECTOR_SERVICE_BASE_URL = "https://wd-vectordb.wmcloud.org";
const VECTOR_SERVICE_VERSION = "wd-vectordb-0.2.1";
const DEFAULT_LANG = "all";
const DEFAULT_TIMEOUT_MS = 2_500;
const SCORE_CHUNK_SIZE = 50;

/**
 * At most this many chunk fetches are in flight at once (see module doc). The
 * global {@link requestScheduler} (concurrency 1 for {@link VECTOR_HOST}) is the
 * real limiter now; this per-call pool must not exceed it, so it stays at 1.
 */
const VECTOR_FETCH_CONCURRENCY = 1;

/** Stable host key for the vector service, shared with siblings via the gate. */
export const VECTOR_HOST = new URL(VECTOR_SERVICE_BASE_URL).host;

/**
 * wd-vectordb is the known weak path: serialize it (concurrency 1) and space
 * successive starts by ~800ms + jitter so a herd released after a cooldown
 * de-syncs instead of re-bursting. The scheduler reads cooldowns from
 * {@link backoffGate} and layers proactive pacing over them.
 */
requestScheduler.configureHost(VECTOR_HOST, {
  concurrency: 1,
  minIntervalMs: 800,
  jitterMs: 250,
});

/** Hard cap on the backoff wait, regardless of what `Retry-After` requests. */
const MAX_RETRY_AFTER_SECONDS = 10;
/** Used when the throttled response has no (or an unparseable) `Retry-After`. */
const DEFAULT_RETRY_AFTER_SECONDS = 2;
/** Backoff between the single 5xx retry. */
const UNAVAILABLE_RETRY_MS = 1_000;

/**
 * Thrown when the vector service rate-limits us (429). Carries the honored wait.
 * @lintignore Thrown internally + imported by tests; prod code matches on `error.name`.
 */
export class VectorThrottledError extends Error {
  readonly retryAfterMs: number;
  constructor(retryAfterMs: number) {
    super(
      "Wikidata's similarity service is rate-limiting requests right now. Wait a moment and retry."
    );
    this.name = "VectorThrottledError";
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * Thrown when the vector service is unavailable (5xx) after a single retry.
 * @lintignore Thrown internally + imported by tests; prod code matches on `error.name`.
 */
export class VectorUnavailableError extends Error {
  constructor(message = "Wikidata's similarity service is unavailable. Retry shortly.") {
    super(message);
    this.name = "VectorUnavailableError";
  }
}

/**
 * Thrown when a 200 response carried rows but EVERY row failed the `parseRows`
 * drop gate (missing `QID`/`PID` or `similarity_score`, e.g. the service renamed
 * a field). Distinct from a genuine empty result so the sink surfaces a
 * parse-shape failure (E5 point 3) instead of a silent `✓ 0n`. Subclasses
 * {@link VectorUnavailableError} so every `instanceof VectorUnavailableError`
 * consumer (negative markers, cooldown escalation) treats it as an outage.
 * @lintignore Thrown internally + asserted in tests.
 */
export class VectorResponseShapeError extends VectorUnavailableError {
  constructor() {
    super(
      "Wikidata's similarity service returned an unreadable response (unexpected shape)."
    );
    this.name = "VectorResponseShapeError";
  }
}

/**
 * Outage hardening for a hard-down host: an escalating {@link backoffGate} cooldown
 * ({@link VECTOR_COOLDOWN_LADDER_MS}, reset by one success) plus per-(query,entity) negative
 * markers that short-circuit a freshly-minted scope key to the parked error without a
 * network call, so scene-revision churn during an outage stops minting doomed requests.
 */
const VECTOR_COOLDOWN_LADDER_MS = [2_000, 30_000, 300_000] as const;

/** Per-host count of consecutive 5xx failures since the last success (the escalation index). */
const consecutiveUnavailable = new Map<string, number>();

/** Report an escalated 5xx cooldown for `host` and advance its escalation index. */
const reportUnavailable = (host: string): void => {
  const priorFailures = consecutiveUnavailable.get(host) ?? 0;
  const step = Math.min(priorFailures, VECTOR_COOLDOWN_LADDER_MS.length - 1);
  consecutiveUnavailable.set(host, priorFailures + 1);
  backoffGate.report(host, VECTOR_COOLDOWN_LADDER_MS[step], "5xx");
};

/** A success clears the escalation so the next outage restarts at the base cooldown. */
const resetUnavailableEscalation = (host: string): void => {
  consecutiveUnavailable.delete(host);
};

/** In-memory TTL for a negative (query,entity) marker — capped at the top of the ladder. */
const NEGATIVE_MARKER_TTL_MS =
  VECTOR_COOLDOWN_LADDER_MS[VECTOR_COOLDOWN_LADDER_MS.length - 1];

interface NegativeMarker {
  expiresAt: number;
  error: VectorThrottledError | VectorUnavailableError;
}

/** `${scoreKeyPrefix}|${qid}` → the failure that parked it. Mirrors the score-cache key. */
const negativeMarkers = new Map<string, NegativeMarker>();

const negativeMarkerKey = (prefix: string, id: string): string => `${prefix}|${id}`;

const markNegative = (
  prefix: string,
  ids: readonly string[],
  error: VectorThrottledError | VectorUnavailableError
): void => {
  const expiresAt = Date.now() + NEGATIVE_MARKER_TTL_MS;
  for (const id of ids) negativeMarkers.set(negativeMarkerKey(prefix, id), { expiresAt, error });
};

const readNegativeMarker = (prefix: string, id: string): NegativeMarker | null => {
  const key = negativeMarkerKey(prefix, id);
  const marker = negativeMarkers.get(key);
  if (!marker) return null;
  if (marker.expiresAt <= Date.now()) {
    negativeMarkers.delete(key);
    return null;
  }
  return marker;
};

/** The parked error to surface when every still-missing id is on a down host. */
const parkedErrorFor = (
  prefix: string,
  ids: readonly string[]
): VectorThrottledError | VectorUnavailableError => {
  for (const id of ids) {
    const marker = readNegativeMarker(prefix, id);
    if (marker) return marker.error;
  }
  return new VectorUnavailableError();
};

export interface WikidataSimilarityScore {
  id: string;
  similarityScore: number;
}

export interface ScoreWikidataSimilarityParams {
  query: string;
  ids: readonly string[];
  lang?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface EnsureEntityVectorsParams {
  ids: readonly string[];
  lang?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface SimilarityResponseRow {
  QID?: string | null;
  PID?: string | null;
  similarity_score?: number;
  /** Per-entity 512-dim unit-norm vector when `return_vectors=true`; field name is unverified so both `vector` and `embedding` are accepted defensively. */
  vector?: number[];
  embedding?: number[];
}

/** A parsed row: the scalar score plus its optionally-harvested raw vector. */
interface ScoredRow {
  id: string;
  similarityScore: number;
  /** Present only when the response carried a parseable vector array. */
  vector?: number[];
}

const normalizeIntent = (query: string): string => normalizeForCompare(query);

const normalizeId = (id: string): string => id.trim().toUpperCase();

/** Normalize, drop blanks, dedupe, and sort a batch of entity ids for both public score/vector functions. */
const normalizeIdSet = (ids: readonly string[]): string[] =>
  [...new Set(ids.map(normalizeId).filter(Boolean))].sort();

const parseRetryAfterSeconds = (header: string | null): number => {
  if (!header) return DEFAULT_RETRY_AFTER_SECONDS;
  const seconds = Number(header);
  if (!Number.isFinite(seconds) || seconds < 0) return DEFAULT_RETRY_AFTER_SECONDS;
  return Math.min(seconds, MAX_RETRY_AFTER_SECONDS);
};

const isThrottled = (status: number): boolean => status === 429;
const isUnavailable = (status: number): boolean => status >= 500 && status <= 599;

const mergeSignals = (
  signal: AbortSignal | undefined,
  timeoutMs: number
): { signal: AbortSignal; cleanup: () => void } => {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timeout = setTimeout(abort, timeoutMs);
  if (signal?.aborted) {
    controller.abort();
  } else {
    signal?.addEventListener("abort", abort, { once: true });
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
    },
  };
};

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

const headersForRequest = (): Record<string, string> =>
  wikimediaHeaders("application/json");

const chunksOf = <T>(values: readonly T[], size: number): T[][] => {
  const chunks: T[][] = [];
  for (let i = 0; i < values.length; i += size) {
    chunks.push(values.slice(i, i + size));
  }
  return chunks;
};

/** Extract the raw vector array from a response row, if present; returns `undefined` for anything that isn't an array so a renamed/absent field never breaks parsing. */
const parseRowVector = (row: SimilarityResponseRow): number[] | undefined => {
  const raw = row.vector ?? row.embedding;
  return Array.isArray(raw) ? raw : undefined;
};

const parseRows = (rows: SimilarityResponseRow[]): ScoredRow[] =>
  rows
    .map((row): ScoredRow | null => {
      const id = normalizeId(row.QID ?? row.PID ?? "");
      const similarityScore = row.similarity_score;
      if (!id || typeof similarityScore !== "number") return null;
      const vector = parseRowVector(row);
      // Omit `vector` entirely when absent so the optional field stays truly optional.
      return vector === undefined ? { id, similarityScore } : { id, similarityScore, vector };
    })
    .filter((row): row is ScoredRow => row !== null);

/**
 * One HTTP round-trip against the similarity service: global pacer + typed errors, retrying
 * a 5xx once before throwing {@link VectorUnavailableError}. Ordering matters: `acquire` waits
 * on the caller's outer signal with no timeout, so queue time is never billed to the per-request
 * timeout, which only starts once a slot is granted; `finally`s guarantee the slot is always released.
 */
const requestScores = async ({
  query,
  ids,
  lang,
  signal,
  timeoutMs,
  fetchImpl,
}: {
  query: string;
  ids: readonly string[];
  lang: string;
  /** The caller's (outer) signal — the acquire wait honors it; the timeout is added after. */
  signal: AbortSignal | undefined;
  timeoutMs: number;
  fetchImpl: typeof fetch;
}): Promise<ScoredRow[]> => {
  const url = new URL("/similarity-score/", VECTOR_SERVICE_BASE_URL);
  url.searchParams.set("query", query);
  url.searchParams.set("qid", ids.join(","));
  url.searchParams.set("lang", lang);
  url.searchParams.set("return_vectors", "true");

  // Wait for a global slot on the outer signal, before any timeout starts.
  const release = await requestScheduler.acquire(VECTOR_HOST, signal);
  try {
    // Re-check the gate now we hold the slot: a sibling may have reported a cooldown
    // while we were queued; park (typed throw, no network) rather than pile on.
    if (backoffGate.getState(VECTOR_HOST) !== null) {
      throw new VectorUnavailableError();
    }
    // Timeout wraps only the fetch (+ 5xx retry), started now that we may send.
    const { signal: fetchSignal, cleanup } = mergeSignals(signal, timeoutMs);
    try {
      const doFetch = () => fetchImpl(url, { headers: headersForRequest(), signal: fetchSignal });

      let response = await doFetch();

      if (!response.ok && isUnavailable(response.status)) {
        // Retry a 5xx once after a short backoff; if it still fails, publish a
        // cooldown so siblings don't immediately re-hammer, and throw typed.
        await delay(UNAVAILABLE_RETRY_MS, fetchSignal);
        response = await doFetch();
        if (!response.ok && isUnavailable(response.status)) {
          // Escalate the shared cooldown so a persistent outage converges to a handful of probes.
          reportUnavailable(VECTOR_HOST);
          throw new VectorUnavailableError();
        }
      }

      if (!response.ok) {
        if (isThrottled(response.status)) {
          const waitSeconds = parseRetryAfterSeconds(response.headers.get("Retry-After"));
          const retryAfterMs = waitSeconds * 1000;
          backoffGate.report(VECTOR_HOST, retryAfterMs, "429");
          throw new VectorThrottledError(retryAfterMs);
        }
        throw new Error(`Wikidata vector similarity failed (${response.status}).`);
      }

      const rows = (await response.json()) as SimilarityResponseRow[];
      const parsed = parseRows(rows);
      // A 200 whose rows ALL fail the drop gate is a parse-shape failure, not a genuine
      // no-match; an empty-array response stays a legitimate zero-match.
      if (Array.isArray(rows) && rows.length > 0 && parsed.length === 0) {
        throw new VectorResponseShapeError();
      }
      // A success ends any outage: reset the escalation so a later blip starts at the base cooldown.
      resetUnavailableEscalation(VECTOR_HOST);
      return parsed;
    } finally {
      cleanup();
    }
  } finally {
    release();
  }
};

/**
 * Persist the harvested vectors from `rows` into `entityVectorStore`, fire-and-forget.
 * Rows without a parseable vector are skipped (silent no-op). Vectors live only here, never in the TanStack cache.
 */
const harvestVectors = (
  rows: ScoredRow[],
  lang: string,
): Map<string, Float32Array> => {
  const resolved = new Map<string, Float32Array>();
  const entries: [string, Float32Array][] = [];
  for (const row of rows) {
    if (row.vector === undefined) continue;
    const vec = Float32Array.from(row.vector);
    resolved.set(row.id, vec);
    entries.push([vectorKey(VECTOR_SERVICE_VERSION, lang, row.id), vec]);
  }
  if (entries.length > 0) void putVectors(entries);
  return resolved;
};

/**
 * Run `worker` over `items` with at most `concurrency` in flight. On the first throw, stop
 * pulling new items and rethrow once in-flight workers settle; their side effects are kept,
 * so a typed throw abandons only not-yet-started items and a retry re-fetches just the delta.
 */
const runPool = async <T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> => {
  let cursor = 0;
  let aborted = false;
  let firstError: unknown = null;

  const runNext = async (): Promise<void> => {
    while (!aborted) {
      const index = cursor++;
      if (index >= items.length) return;
      try {
        await worker(items[index]);
      } catch (error) {
        if (!aborted) {
          aborted = true;
          firstError = error;
        }
        return;
      }
    }
  };

  const runnerCount = Math.min(concurrency, items.length);
  await Promise.all(Array.from({ length: runnerCount }, () => runNext()));

  if (aborted) throw firstError;
};

/**
 * Remove cached vector-similarity entries from the shared TanStack cache and clear the
 * in-memory entity vector cache. The durable IDB score/vector entries are intentionally NOT
 * force-cleared here: they're content-addressed and expire via TTL / idle-time `trimStore`.
 */
export const clearWikidataVectorCache = (): void => {
  queryClient.removeQueries({ queryKey: wikidataVectorRootKey });
  clearVectorMemory();
};

export const scoreWikidataSimilarity = async ({
  query,
  ids,
  lang = DEFAULT_LANG,
  signal,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = sendRequest,
}: ScoreWikidataSimilarityParams): Promise<WikidataSimilarityScore[]> => {
  const normalizedQuery = normalizeIntent(query);
  // Dedupe + GLOBAL sort: a stable, order-independent id set means the same
  // scene scored in any node order hits the same per-entity cache keys.
  const uniqueIds = normalizeIdSet(ids);
  if (!normalizedQuery || uniqueIds.length === 0) return [];

  // Per-(query, entity) cache: ids already scored for this query skip the network.
  const prefix = await scoreKeyPrefix(VECTOR_SERVICE_VERSION, lang, normalizedQuery);
  const cached = await getScores(prefix, uniqueIds);

  const scores = new Map<string, number>(cached);
  const missing = uniqueIds.filter((id) => !cached.has(id));

  if (missing.length > 0) {
    // (E1) Park on a down host: while the vector host is in an active cooldown,
    // do NOT probe — a freshly-minted scope key (scene-revision churn) for a host
    // that just 500'd must not re-hammer it. If we resolved nothing from cache,
    // surface the parked failure so the sink shows `throttled`, not a silent 0n;
    // otherwise serve the cached partial without touching the network.
    if (backoffGate.getState(VECTOR_HOST) !== null) {
      if (scores.size === 0) throw parkedErrorFor(prefix, missing);
    } else {
      const chunks = chunksOf(missing, SCORE_CHUNK_SIZE);
      await runPool(chunks, VECTOR_FETCH_CONCURRENCY, async (chunk) => {
        try {
          const fetched = await queryClient.fetchQuery({
            queryKey: wikidataVectorScoreQueryKey(
              `${VECTOR_SERVICE_VERSION}|${lang}|${normalizedQuery}`,
              chunk,
            ),
            staleTime: Infinity,
            // The fetcher already does its own typed retry (one 5xx retry); the
            // throttle must surface as a single typed throw, so disable TanStack's
            // default retry to avoid a hidden second fetch masking the 429.
            retry: false,
            queryFn: async (): Promise<WikidataSimilarityScore[]> => {
              const rows = await requestScores({
                query: normalizedQuery,
                ids: chunk,
                lang,
                signal,
                timeoutMs,
                fetchImpl,
              });

              // Persist per-entity scores + harvest vectors, both fire-and-forget.
              void putScores(prefix, rows.map((row) => [row.id, row.similarityScore]));
              harvestVectors(rows, lang);

              // Strip vectors: the fetchQuery cache + return type stay score-only, so
              // 100KB+ vector arrays never sit in the dehydrated TanStack cache.
              return rows.map((row) => ({ id: row.id, similarityScore: row.similarityScore }));
            },
          });

          for (const { id, similarityScore } of fetched) {
            scores.set(id, similarityScore);
          }
        } catch (error) {
          // Remember this (query, entity) failure so a sibling scope key parks
          // instead of re-issuing the same doomed request during the cooldown.
          if (error instanceof VectorThrottledError || error instanceof VectorUnavailableError) {
            markNegative(prefix, chunk, error);
          }
          throw error;
        }
      });
    }
  }

  return uniqueIds
    .filter((id) => scores.has(id))
    .map((id) => ({ id, similarityScore: scores.get(id)! }));
};

/**
 * Ensure entity vectors are available for `ids` (cached or backfilled), returning
 * `Map<entityId, Float32Array>`. Missing ids are fetched via the same gated/chunked/pooled
 * path as scoring, with an arbitrary non-empty query since the scores are discarded here.
 */
export const ensureEntityVectors = async ({
  ids,
  lang = DEFAULT_LANG,
  signal,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = sendRequest,
}: EnsureEntityVectorsParams): Promise<Map<string, Float32Array>> => {
  const uniqueIds = normalizeIdSet(ids);
  if (uniqueIds.length === 0) return new Map();

  const keys = uniqueIds.map((id) => vectorKey(VECTOR_SERVICE_VERSION, lang, id));
  const cachedVectors = await getVectors(keys);

  // Map the composite `vectorKey`s back to raw entity ids for the return value,
  // and collect the ids still needing a fetch.
  const resolved = new Map<string, Float32Array>();
  const missing: string[] = [];
  uniqueIds.forEach((id, index) => {
    const vec = cachedVectors.get(keys[index]);
    if (vec !== undefined) resolved.set(id, vec);
    else missing.push(id);
  });

  if (missing.length === 0) return resolved;

  // Any non-empty query works — we only want the vectors, not the scores.
  const backfillQuery = missing[0];
  const chunks = chunksOf(missing, SCORE_CHUNK_SIZE);
  await runPool(chunks, VECTOR_FETCH_CONCURRENCY, async (chunk) => {
    const rows = await requestScores({
      query: backfillQuery,
      ids: chunk,
      lang,
      signal,
      timeoutMs,
      fetchImpl,
    });

    for (const [id, vec] of harvestVectors(rows, lang)) {
      resolved.set(id, vec);
    }
  });

  return resolved;
};
