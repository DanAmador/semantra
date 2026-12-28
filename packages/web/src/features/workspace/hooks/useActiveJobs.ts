import type { Job as LegacyJob, JobStatus as LegacyJobStatus } from "@semantra/core/job";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { pruneUnseen, stampFirstSeen } from "./firstSeenClock";
import { useJobsRuntime } from "./useJobsRuntime";

import type { ConnectorId } from "@/entities/query/lib/connectors";
import { VECTOR_HOST } from "@/entities/query/lib/wikidataVectorClient";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useQueryRunStore } from "@/entities/query/store/queryRunStore";
import { useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useSinkErrorStore } from "@/features/scene/graph/simulation/state/sinkErrorStore";
import { useRestoreProgressStore } from "@/features/scene/query-explorer/restoreProgressStore";
import { useSinkStalenessStore } from "@/features/scene/query-explorer/sinkStalenessStore";
import * as backoffGate from "@/shared/api/backoffGate";
import {
  IMPORTS_SOURCE_ID,
  type LocalJob,
  type LocalJobKind,
  type LocalJobResult,
} from "@/shared/jobs/useLocalJobStore";
import { clearInterval, clearTimeout, setInterval, setTimeout } from "@/shared/lib/timers";

/**
 * Read-only projection of three work-in-flight surfaces (`useJobsRuntime`,
 * `useNamedQueryStore.status`, `useSemanticQueryResultStore.entries[*].statuses`)
 * into one shape. Ephemeral, never persisted, never mutates any source store.
 */
export type RuntimeJobKind =
  | "import"
  | "query-run"
  | "sink-score"
  | "path"
  | "expand"
  | "restore";

export type RuntimeJobState = "queued" | "running" | "throttled" | "done" | "error";

export type RuntimeJobTarget =
  | { type: "query"; queryId: string; handle: string }
  | { type: "source"; sourceId: string }
  | { type: "sink"; sinkQueryId: string }
  | { type: "restore" }
  /** App-level work no source owns (an import), shown in the Scene's jobs popup, not a source's list. */
  | { type: "app" };

export interface RuntimeJobError {
  message: string;
  retriable?: boolean;
  /** Wall-clock timestamp (ms) the job may be retried — sourced from `backoffGate`. */
  retryAt?: number;
}

export interface RuntimeJob {
  /** Stable per execution. */
  id: string;
  kind: RuntimeJobKind;
  state: RuntimeJobState;
  /** What the work is FOR — the join key. */
  target: RuntimeJobTarget;
  /** What the job is about, worded for people, when its producer named it (a file or folder name). */
  label?: string;
  connectorId?: ConnectorId;
  progress?: { completed?: number; total?: number; message?: string };
  /** What a finished job made (an import's Datasets and nodes). */
  result?: LocalJobResult;
  /** What a finished job left out, which is not a failure. */
  note?: string;
  error?: RuntimeJobError;
  /** Optional user action for an actionable job (e.g. a queued sink-score staleness job's "re-score now"). */
  action?: { label: string; run: () => void };
  startedAt: number;
  finishedAt?: number;
}

const LEGACY_STATUS_TO_STATE: Record<LegacyJobStatus, RuntimeJobState> = {
  running: "running",
  succeeded: "done",
  failed: "error",
};

const LOCAL_KIND_TO_RUNTIME_KIND: Record<LocalJobKind, RuntimeJobKind> = {
  "wikidata:seed": "import",
  "wikidata:path": "path",
  "wikidata:expand": "expand",
  import: "import",
};

/** Project a legacy `Job` into a `RuntimeJob`; its kind maps through `LocalJobKind`. */
const projectLegacyJob = (
  job: LegacyJob,
  connectorIdBySource: ReadonlyMap<string, ConnectorId>,
  queryById: ReadonlyMap<string, NamedQuery>
): RuntimeJob => {
  const sourceId = job.scope.kind === "source" ? job.scope.sourceId : "";
  const kind: RuntimeJobKind = LOCAL_KIND_TO_RUNTIME_KIND[job.type as LocalJobKind] ?? "import";

  // A LocalJob tagged with a NamedQuery id reads as that query (single row for a
  // seed/path/expand); its query-run twin is deduped out below. Untagged falls back to source.
  const queryId = (job as Partial<LocalJob>).queryId;
  const coveringQuery = queryId ? queryById.get(queryId) : undefined;
  const target: RuntimeJobTarget = coveringQuery
    ? { type: "query", queryId: coveringQuery.id, handle: coveringQuery.handle }
    : sourceId === IMPORTS_SOURCE_ID
      ? { type: "app" }
      : { type: "source", sourceId };
  const { label, note } = job as Partial<LocalJob>;

  return {
    id: job.id,
    kind,
    state: LEGACY_STATUS_TO_STATE[job.status],
    target,
    ...(label ? { label } : {}),
    connectorId: connectorIdBySource.get(sourceId),
    progress: job.progress
      ? {
          completed: job.progress.completed,
          total: job.progress.total,
          message: job.progress.message,
        }
      : undefined,
    ...(job.result ? { result: job.result as LocalJobResult } : {}),
    ...(note !== undefined ? { note } : {}),
    error: job.error ? { message: job.error.message, retriable: job.error.retriable } : undefined,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
  };
};

// These statuses carry no timestamp, so we stamp one on first observation of a
// live (running/fetching/throttled) state and forget it once that state ends.
// Module-level so a stamp survives the indicator remounting.
const queryRunFirstSeenAt = new Map<string, number>();
const sinkFetchFirstSeenAt = new Map<string, number>();
// Single scene-global staleness stamp, keyed by a constant.
const sinkStalenessFirstSeenAt = new Map<string, number>();
const SINK_STALENESS_KEY = "staleness";
// Single scene-global restore stamp, keyed by a constant.
const restoreFirstSeenAt = new Map<string, number>();
const RESTORE_KEY = "restore";
// Per-sink first-seen clock for failed-score error jobs.
const sinkErrorFirstSeenAt = new Map<string, number>();

/** Test-only: reset the module-level first-seen clocks between test cases. */
export const __resetActiveJobsClocksForTest = (): void => {
  queryRunFirstSeenAt.clear();
  sinkFetchFirstSeenAt.clear();
  sinkStalenessFirstSeenAt.clear();
  restoreFirstSeenAt.clear();
  sinkErrorFirstSeenAt.clear();
};

/**
 * Merge the three work-in-flight surfaces into one `RuntimeJob[]`, read-only.
 * `sourceId` scopes the local-job slice like `useJobsRuntime`
 * (pass `""`/`null` for "all sources"); query-run and sink-score are scene-global.
 */
export const useActiveJobs = (sourceId: string | null): RuntimeJob[] => {
  const { jobs: legacyJobs } = useJobsRuntime(sourceId);
  const namedQueryStatus = useNamedQueryStore((s) => s.status);
  const namedQueries = useNamedQueryStore((s) => s.queries);
  const runningHandles = useQueryRunStore((s) => s.runningHandles);
  const semanticEntries = useSemanticQueryResultStore((s) => s.entries);
  const attachedSources = useSceneDataSourceStore((s) => s.attachedSources);
  const sinkPendingCount = useSinkStalenessStore((s) => s.pendingCount);
  const sinkFlush = useSinkStalenessStore((s) => s.flush);
  const restoreActive = useRestoreProgressStore((s) => s.active);
  const restoreTotal = useRestoreProgressStore((s) => s.total);
  const restoreCompleted = useRestoreProgressStore((s) => s.completed);
  const sinkErrors = useSinkErrorStore((s) => s.errorBySinkId);

  // Subscribe to backoffGate so cooldown changes are observed, and tick once a
  // second while a cooldown is live so the countdown advances and releases on expiry.
  const cooldownUntil = useSyncExternalStore(
    backoffGate.subscribe,
    () => backoffGate.getState(VECTOR_HOST)?.untilTs ?? 0
  );
  const [cooldownTick, setCooldownTick] = useState(0);
  useEffect(() => {
    if (!backoffGate.getState(VECTOR_HOST)) return;
    const interval = setInterval(() => setCooldownTick((t) => t + 1), 1000);
    return () => clearInterval(interval);
  }, [cooldownUntil, cooldownTick]);

  return useMemo(() => {
    const connectorIdBySource = new Map<string, ConnectorId>();
    for (const [id, source] of attachedSources) {
      connectorIdBySource.set(id, source.connectorId);
    }

    const queryById = new Map<string, NamedQuery>();
    for (const q of namedQueries) queryById.set(q.id, q);

    const jobs: RuntimeJob[] = legacyJobs.map((job) =>
      projectLegacyJob(job, connectorIdBySource, queryById)
    );

    // (2) useNamedQueryStore.status — running handles become query-run jobs,
    // except handles already covered by a LocalJob carrying that query's id
    // (a Wikidata seed/path/expand shows as its single LocalJob row, not both).
    const coveredQueryIds = new Set<string>();
    for (const job of legacyJobs) {
      const queryId = (job as Partial<LocalJob>).queryId;
      if (queryId) coveredQueryIds.add(queryId);
    }

    const liveQueryRunKeys = new Set<string>();
    for (const handle of Object.keys(runningHandles)) {
      const query = namedQueries.find((q) => q.handle === handle);
      if (query && coveredQueryIds.has(query.id)) continue;
      liveQueryRunKeys.add(handle);
      const status = namedQueryStatus[handle];
      jobs.push({
        id: `query-run:${handle}`,
        kind: "query-run",
        state: "running",
        target: { type: "query", queryId: query?.id ?? handle, handle },
        progress:
          status?.count !== undefined ? { completed: status.count } : undefined,
        startedAt: stampFirstSeen(queryRunFirstSeenAt, handle),
      });
    }
    pruneUnseen(queryRunFirstSeenAt, liveQueryRunKeys);

    // (3) useSemanticQueryResultStore.entries[*].statuses — "fetching" becomes a
    // running sink-score job; "error" with an active cooldown becomes throttled.
    const liveSinkFetchKeys = new Set<string>();
    const vectorCooldown = backoffGate.getState(VECTOR_HOST);
    for (const entry of Object.values(semanticEntries)) {
      const sinkIdRaw = entry.descriptor.params.sinkId;
      const sinkQueryId =
        typeof sinkIdRaw === "string" && sinkIdRaw.length > 0 ? sinkIdRaw : entry.descriptor.id;

      for (const status of entry.statuses) {
        const key = `${entry.descriptor.id}:${status.sourceId}`;
        if (status.status === "fetching") {
          liveSinkFetchKeys.add(key);
          jobs.push({
            id: `sink-score:${key}`,
            kind: "sink-score",
            state: "running",
            target: { type: "sink", sinkQueryId },
            startedAt: stampFirstSeen(sinkFetchFirstSeenAt, key),
          });
        } else if (status.status === "error" && vectorCooldown) {
          liveSinkFetchKeys.add(key);
          jobs.push({
            id: `sink-score:${key}`,
            kind: "sink-score",
            state: "throttled",
            target: { type: "sink", sinkQueryId },
            error: {
              message: status.error ?? "Vector service unavailable",
              retriable: true,
              retryAt: vectorCooldown.untilTs,
            },
            startedAt: stampFirstSeen(sinkFetchFirstSeenAt, key),
          });
        }
      }
    }
    pruneUnseen(sinkFetchFirstSeenAt, liveSinkFetchKeys);

    // sinkErrorStore — project each failed sink score as an `error` sink-score
    // job so it surfaces in the jobs pill; dedupe below collapses it against
    // any live fetch/throttle row for the same sink.
    for (const [sinkId, info] of sinkErrors) {
      jobs.push({
        id: `sink-score:error:${sinkId}`,
        kind: "sink-score",
        state: "error",
        target: { type: "sink", sinkQueryId: sinkId },
        error: { message: info.message },
        startedAt: stampFirstSeen(sinkErrorFirstSeenAt, sinkId),
      });
    }
    pruneUnseen(sinkErrorFirstSeenAt, new Set(sinkErrors.keys()));

    // sinkStalenessStore — a pending (unscored) node count surfaces as one
    // scene-global `queued` sink-score job whose action re-scores.
    if (sinkPendingCount > 0) {
      jobs.push({
        id: "sink-score:staleness",
        kind: "sink-score",
        state: "queued",
        target: { type: "sink", sinkQueryId: SINK_STALENESS_KEY },
        progress: { completed: sinkPendingCount },
        action: sinkFlush
          ? {
              label: `Re-score ${sinkPendingCount} ${sinkPendingCount === 1 ? "node" : "nodes"}`,
              run: sinkFlush,
            }
          : undefined,
        startedAt: stampFirstSeen(sinkStalenessFirstSeenAt, SINK_STALENESS_KEY),
      });
    } else {
      sinkStalenessFirstSeenAt.delete(SINK_STALENESS_KEY);
    }

    // restoreProgressStore — while a post-reload scene restore is draining,
    // surface one `restore` job with "k/n" progress.
    if (restoreActive && restoreTotal > 0) {
      jobs.push({
        id: "restore:scene",
        kind: "restore",
        state: "running",
        target: { type: "restore" },
        progress: {
          completed: restoreCompleted,
          total: restoreTotal,
          message: `Restoring scene… ${restoreCompleted}/${restoreTotal}`,
        },
        startedAt: stampFirstSeen(restoreFirstSeenAt, RESTORE_KEY),
      });
    } else {
      restoreFirstSeenAt.delete(RESTORE_KEY);
    }

    // Dedupe by join-key so a sink never renders twice: two statuses for the
    // same sink collapse to one row keyed by its sink target; other jobs keep their own id.
    const seen = new Set<string>();
    const deduped: RuntimeJob[] = [];
    for (const job of jobs) {
      const key =
        job.target.type === "sink" ? `sink:${job.target.sinkQueryId}` : job.id;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(job);
    }
    return deduped;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `cooldownTick`/`cooldownUntil` are deliberate timer ticks that force periodic re-dedup as job cooldowns expire (their values aren't read inside the callback).
  }, [
    legacyJobs,
    namedQueryStatus,
    namedQueries,
    runningHandles,
    semanticEntries,
    attachedSources,
    sinkPendingCount,
    sinkFlush,
    restoreActive,
    restoreTotal,
    restoreCompleted,
    sinkErrors,
    cooldownUntil,
    cooldownTick,
  ]);
};

/** A job's card waits this long (quiet-scene 130): work that ends sooner is told by its own message, not a card. */
export const JOB_CARD_DELAY_MS = 2000;

/**
 * Whether a job has earned a card at `now`: it is still going, or ended, after {@link JOB_CARD_DELAY_MS}.
 * A failure, a note and an action (a re-score) are shown at once: the person must see them.
 */
const earnsCard = (job: RuntimeJob, now: number): boolean => {
  if (job.state === "error" || job.note !== undefined || job.action) return true;
  return (job.finishedAt ?? now) - job.startedAt >= JOB_CARD_DELAY_MS;
};

/**
 * The jobs that show a card: those past the two-second mark. A timer re-renders the caller the moment
 * the next waiting job crosses it; a job that finishes first never does.
 */
export const useJobsWithCards = (jobs: RuntimeJob[]): RuntimeJob[] => {
  const [, setTick] = useState(0);
  const now = Date.now();
  const waits = jobs
    .filter((job) => job.finishedAt === undefined && !earnsCard(job, now))
    .map((job) => job.startedAt + JOB_CARD_DELAY_MS - now);
  const nextWait = waits.length > 0 ? Math.min(...waits) : null;
  useEffect(() => {
    if (nextWait === null) return;
    const timer = setTimeout(() => setTick((tick) => tick + 1), Math.max(nextWait, 0));
    return () => clearTimeout(timer);
  }, [nextWait]);
  return jobs.filter((job) => earnsCard(job, now));
};
