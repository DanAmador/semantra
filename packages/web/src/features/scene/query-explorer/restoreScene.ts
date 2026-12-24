import { toast } from "sonner";

import { useGraphStore } from "@/entities/brain/store";
import { compoundResultNodeIds } from "@/entities/query/lib/compoundResultNodeIds";
import { connectorShouldLoadAllOnSceneEntry } from "@/entities/query/lib/connectorRuntime";
import { importedConnector } from "@/entities/query/lib/importedConnector";
import {
  runNamedQuery,
  runWithConcurrency,
} from "@/entities/query/lib/runNamedQuery";
import { connectorRegistry, type ConnectorId } from "@/entities/query/model/connector";
import {
  statusIsDone,
  type NamedQuery,
  type NamedQueryStatus,
  type Producer,
} from "@/entities/query/model/namedQuery";
import { collectQueryDependents } from "@/entities/query/model/queryDependencies";
import { recomputeCompoundCount, useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useQueryRunStore } from "@/entities/query/store/queryRunStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import {
  hydratedDatasetsWithUnknownConnector,
  takeUnnamedDatasetsWithUnknownConnector,
} from "@/entities/workspace/workspaceDoc";
import { refetchSampleGraph, sampleGraphForSourceName } from "@/features/datasets/model/sampleGraphs";
import { loadAllIntoScene } from "@/features/scene/query-explorer/loadAllControls";
import { useRestoreProgressStore } from "@/features/scene/query-explorer/restoreProgressStore";
import {
  selectRestorableQueries,
  shouldRunRestorableQueryOnMount,
} from "@/features/scene/query-explorer/restoreQueries";
// A runtime-safe import cycle (structuralQueryControls imports `retryNamedQuery` from
// here): both sides only call each other inside functions, never at module load.
import { respawn as respawnMaterializations } from "@/features/scene/query-explorer/structuralQueryControls";
import { isEmbedded } from "@/shared/host/currentHost";
import { errorMessage } from "@/shared/lib/errors";

export interface RunSceneRestoreOptions {
  /** Aborts the loop between queries (e.g. the scene unmounted mid-restore). */
  shouldCancel?: () => boolean;
  /**
   * Re-run every restorable query even if already `done`/`running`. Mount
   * restore is idempotent, but an explicit workspace import must always
   * re-run since the imported doc is the source of truth.
   */
  force?: boolean;
}

/** Per-connector in-flight fetch cap (the documented Wikidata 429 ceiling); distinct
 *  connectors still drain in parallel. */
const RESTORE_FETCH_CONCURRENCY = 2;

/** Replacement runs are superseded as a closure, never allowed to race a newer save. */
const editControllers = new Map<string, AbortController>();

/** Grouping key for the fetch pool. Never compared against a literal — only used
 *  to partition independent queries into per-connector pools. */
const connectorKeyForSource = (sourceId: string): string =>
  useSceneDataSourceStore.getState().attachedSources.get(sourceId)?.connectorId ?? "unbound";

const restoreConnectorKey = (q: NamedQuery, sourceId: string): string => {
  const p = q.producer;
  if (p.kind === "remote") return p.plan.connectorId;
  if (p.kind === "compound") {
    const child = p.children.find((c) => c.producer.kind === "remote");
    if (child?.producer.kind === "remote") return child.producer.plan.connectorId;
    return connectorKeyForSource(sourceId);
  }
  return "default";
};

/** Resolve the source a remote/compound query fetches against, or `null` when it
 *  fetches from no source: a pipeline, or a compound with no remote child (a Query
 *  folder, re-evaluated locally in its own pool; see `LOCAL_POOL_KEY`). */
const restoreSourceId = (q: NamedQuery): string | null => {
  if (q.producer.kind === "compound") {
    const firstChild = q.producer.children.find(
      (child) => child.producer.kind === "remote"
    );
    return firstChild?.producer.kind === "remote"
      ? firstChild.producer.plan.sourceId
      : null;
  }
  if (q.producer.kind === "remote") return q.producer.plan.sourceId;
  return null;
};

/** The sources whose Queries must land before this one's, as its connector says (065: an opened file's folder). */
const restoresAfter = (q: NamedQuery): readonly string[] => {
  const remote =
    q.producer.kind === "compound" ? q.producer.children.find((child) => child.producer.kind === "remote")?.producer : q.producer;
  if (remote?.kind !== "remote") return [];
  return connectorRegistry.get(remote.plan.connectorId)?.restoresAfter?.(remote.plan.sourceId) ?? [];
};

/**
 * Queries in waves, in their order: a wave holds every query none of whose `restoresAfter` sources
 * has a query still waiting, so a folder's load has landed before an opened file's starts (065),
 * whatever order the Workspace lists them in. A cycle, which nothing makes, runs what is left together.
 */
const inRestoreWaves = (queries: readonly NamedQuery[]): NamedQuery[][] => {
  const waves: NamedQuery[][] = [];
  let rest = [...queries];
  while (rest.length > 0) {
    const waiting = new Set(rest.map(restoreSourceId).filter((sourceId): sourceId is string => sourceId !== null));
    const ready = rest.filter((q) => !restoresAfter(q).some((sourceId) => waiting.has(sourceId)));
    const wave = ready.length > 0 ? ready : rest;
    waves.push(wave);
    rest = rest.filter((q) => !wave.includes(q));
  }
  return waves;
};

/**
 * Dispatches one query through the restore path: surface "running", fetch, commit
 * (serialized via runNamedQuery's funnel), stamp `error` on failure. Reads fresh
 * state so it's safe standalone (a retry) or from the restore pool.
 */
const dispatchQuery = async (
  q: NamedQuery,
  sourceId: string,
  shouldCancel?: () => boolean
): Promise<void> => {
  if (shouldCancel?.()) return;

  // Surface progress: the query lights up "running" while it loads instead of
  // sitting silently on "idle"/"error" until it resolves.
  useNamedQueryStore.getState().setStatus(q.handle, {
    state: "running",
    enabled: true,
    error: undefined,
  });

  try {
    await runNamedQuery(q, { brain: useGraphStore.getState().brain, sourceId });
    // Terminal safety net: if the run path returned without writing a "done"
    // terminal, stamp it here rather than leaking an eternal "running" job.
    if (useQueryRunStore.getState().isRunning(q.handle)) {
      const store = useNamedQueryStore.getState();
      store.setStatus(q.handle, {
        ...store.status[q.handle],
        state: "done",
        enabled: true,
      });
    }
  } catch (err) {
    useNamedQueryStore.getState().setStatus(q.handle, {
      state: "error",
      error: errorMessage(err, "Restore failed"),
      enabled: false,
    });
    console.error(`[restoreScene] restored query failed for ${q.id}:`, err);
  }
};

/**
 * Re-dispatches an errored query row. Idempotent against an in-flight run (left
 * alone); the row goes back to `error` on failure, never a silent no-op.
 */
export const retryNamedQuery = async (queryId: string): Promise<void> => {
  const store = useNamedQueryStore.getState();
  const q = store.queries.find((query) => query.id === queryId);
  if (!q) return;
  if (useQueryRunStore.getState().isRunning(q.handle)) return; // already in flight
  // A retry is an explicit user decision to make this durable query live again.
  // Persist it before dispatch so a concurrent workspace save cannot preserve a
  // disabled descriptor after the run has already materialized its payload.
  store.setEnabled(q.id, true);
  await dispatchQuery(q, restoreSourceId(q) ?? "");
};

/** Replaces a durable definition without changing its identity, then re-evaluates it before each enabled dependant; failure records the new definition as stale/error instead of blanking the scene. */
export const editAndRerunNamedQuery = async (replacement: NamedQuery): Promise<void> => {
  const store = useNamedQueryStore.getState();
  const previous = store.queries.find((query) => query.id === replacement.id);
  if (!previous) throw new Error(`Unknown query ${replacement.id}`);
  if (previous.handle !== replacement.handle) throw new Error("A query handle is immutable.");

  const closure = [replacement, ...collectQueryDependents(previous, store.queries)];
  for (const query of closure) editControllers.get(query.id)?.abort();
  const controller = new AbortController();
  for (const query of closure) editControllers.set(query.id, controller);

  const dependents = closure.slice(1);
  store.upsert(replacement);
  // Editing a dormant definition is a durable edit, not an implicit enable.
  // It will run only when the user explicitly turns the row back on.
  if (replacement.enabled === false) return;
  const sourceId = restoreSourceId(replacement) ?? "";
  const ordered = [replacement, ...dependents];

  // Disabled dependents are intentionally not executed, but are visibly stale:
  // their cached result is retained until the user explicitly re-enables them.
  for (const query of ordered) {
    if (query.enabled === false) {
      const status = useNamedQueryStore.getState().status[query.handle];
      useNamedQueryStore.getState().setStatus(query.handle, {
        ...status,
        stale: true,
        error: "stale: an upstream query definition changed",
        enabled: false,
      });
    }
  }

  for (const query of ordered) {
    const current = useNamedQueryStore.getState().queries.find((candidate) => candidate.id === query.id);
    if (!current || current.enabled === false) continue;
    const priorStatus = useNamedQueryStore.getState().status[current.handle];
    useNamedQueryStore.getState().setStatus(current.handle, {
      ...priorStatus,
      state: "running",
      enabled: true,
      stale: true,
      error: undefined,
    });
    try {
      await runNamedQuery(current, { brain: useGraphStore.getState().brain, sourceId: restoreSourceId(current) ?? sourceId, signal: controller.signal });
      if (editControllers.get(current.id) !== controller) return;
      const next = useNamedQueryStore.getState();
      next.setStatus(current.handle, { ...next.status[current.handle], state: "done", enabled: true, stale: false, error: undefined });
    } catch (error) {
      if (editControllers.get(current.id) !== controller || controller.signal.aborted) return;
      const next = useNamedQueryStore.getState();
      next.setStatus(current.handle, {
        ...next.status[current.handle],
        state: "error",
        enabled: true,
        stale: true,
        error: errorMessage(error, "Replacement run failed"),
      });
      if (current.id === replacement.id) break;
    }
  }
  for (const query of ordered) if (editControllers.get(query.id) === controller) editControllers.delete(query.id);
};

interface SourceBindingSeen {
  sourceName: string;
  connectorIds: Set<ConnectorId>;
}

/** Record that `sourceId` is bound to `connectorId` (a source can be seen under several). */
const noteSource = (
  into: Map<string, SourceBindingSeen>,
  sourceId: string,
  sourceName: string,
  connectorId: ConnectorId
): void => {
  const seen = into.get(sourceId);
  if (seen) {
    seen.connectorIds.add(connectorId);
    if (!seen.sourceName) seen.sourceName = sourceName;
  } else {
    into.set(sourceId, { sourceName, connectorIds: new Set([connectorId]) });
  }
};

/** Every source a query (or compound child) is bound to, with the connector its plan names. */
const collectQuerySources = (queries: readonly NamedQuery[], into: Map<string, SourceBindingSeen>): void => {
  const visit = (query: NamedQuery) => {
    const producer = query.producer;
    if (producer.kind === "remote") {
      noteSource(into, producer.plan.sourceId, producer.plan.sourceName, producer.plan.connectorId);
    }
    if (producer.kind === "compound") producer.children.forEach(visit);
  };
  queries.forEach(visit);
};

const missingSourcesMessage = (names: readonly string[]): string =>
  names.length === 1
    ? `"${names[0]}" was an imported file and isn't loaded anymore. Import the file again to explore it.`
    : `${names.length} imported files aren't loaded anymore (${names.map((name) => `"${name}"`).join(", ")}). Import them again to explore them.`;

const unknownConnectorMessage = (names: readonly string[]): string =>
  `${names.length} Dataset${names.length === 1 ? "" : "s"} (${names.map((name) => `"${name}"`).join(", ")}) used a connector this version does not have.`;

/**
 * #171 Q2, Q3: the Datasets a hydrate found under a connector this build does not register are
 * named once, the first restore after it; their Queries stay saved and never run.
 */
const nameDatasetsWithUnknownConnector = (): void => {
  const unnamed = takeUnnamedDatasetsWithUnknownConnector();
  if (unnamed.length === 0) return;
  toast.warning(unknownConnectorMessage(unnamed.map(({ sourceName }) => sourceName)));
};

/**
 * Session-only sources (imported files) live in memory, so after a reload a saved scene
 * can name one whose data is gone. Synchronous on purpose: the common "nothing missing"
 * path must not delay the restore pool by even a microtask.
 */
const findUnavailableSources = (): Array<{ sourceId: string; sourceName: string; connectorIds: Set<ConnectorId> }> => {
  const sources = new Map<string, SourceBindingSeen>();
  // Query plans first: they name the connector that actually serves them, whereas a
  // hydrated binding can carry a stand-in connector id for sources it doesn't know.
  collectQuerySources(useNamedQueryStore.getState().queries, sources);
  for (const source of useSceneDataSourceStore.getState().attachedSources.values()) {
    noteSource(sources, source.sourceId, source.sourceName, source.connectorId);
  }

  const missing: Array<{ sourceId: string; sourceName: string; connectorIds: Set<ConnectorId> }> = [];
  for (const [sourceId, { sourceName, connectorIds }] of sources) {
    const gone = Array.from(connectorIds).some((connectorId) => {
      const connector = connectorRegistry.get(connectorId);
      return connector?.isSourceAvailable ? !connector.isSourceAvailable(sourceId) : false;
    });
    if (gone) missing.push({ sourceId, sourceName, connectorIds });
  }
  return missing;
};

/**
 * A missing source whose name and content match one of the app's own bundled sample
 * assets recovers itself: re-fetch the asset and re-register it under the same
 * connector, with no attach/query side effects (those already exist, restored from
 * the doc). The dataset id is content-derived, so a byte-identical asset lands back on
 * the exact id its saved queries already name; a changed or absent asset falls through
 * to "still missing" rather than risk swapping in different data under old queries.
 */
const tryRecoverBundledSample = async (source: {
  sourceId: string;
  sourceName: string;
  connectorIds: Set<ConnectorId>;
}): Promise<boolean> => {
  if (!source.connectorIds.has(importedConnector.id)) return false;
  const sample = sampleGraphForSourceName(source.sourceName);
  if (!sample) return false;
  try {
    const recovered = await refetchSampleGraph(sample);
    return recovered.sourceId === source.sourceId;
  } catch {
    return false;
  }
};

/**
 * #111 controller ruling: a restore never deletes saved queries it couldn't restore —
 * they stay saved (and their source stays attached) for a later restore, so the user's
 * work is never silently thinned out across reloads. A bundled sample recovers itself
 * first (re-fetch + re-import, so its queries restore normally and no toast fires for
 * it); whatever is still missing after that just gets the one toast, said once.
 * Returns the sources still missing, so the caller can skip dispatching their queries
 * this pass instead of a doomed fetch attempt.
 */
const recoverOrDropUnavailableSources = async (
  missing: ReadonlyArray<{ sourceId: string; sourceName: string; connectorIds: Set<ConnectorId> }>
): Promise<Array<{ sourceId: string; sourceName: string }>> => {
  const stillMissing: Array<{ sourceId: string; sourceName: string }> = [];
  for (const source of missing) {
    if (await tryRecoverBundledSample(source)) continue;
    stillMissing.push({ sourceId: source.sourceId, sourceName: source.sourceName });
  }
  if (stillMissing.length > 0) {
    toast.warning(missingSourcesMessage(stillMissing.map(({ sourceName }) => sourceName)));
  }
  return stillMissing;
};

/**
 * Are this query's own result nodes on screen? A query that produced nothing has
 * nothing to show, so it counts as on screen.
 */
const isOnScreen = (q: NamedQuery, status: Record<string, NamedQueryStatus>): boolean => {
  const graph = useGraphStore.getState().brain.graph;
  return compoundResultNodeIds(q, status).every((id) => graph.hasNode(id));
};

/** Does this (non-compound) query hold its own fetched payload, the respawn source? */
const hasCachedPayload = (handle: string, status: Record<string, NamedQueryStatus>): boolean =>
  (status[handle]?.materializations?.length ?? 0) > 0;

/** Pool for compounds with no remote child: evaluated against the brain, no fetch. */
const LOCAL_POOL_KEY = "local";

/**
 * A done compound whose nodes are missing comes back CHILD BY CHILD: a child that holds
 * its own cached payload respawns (no connector call), a child that doesn't re-runs.
 * The parent is done only when every child is back; otherwise it records the error,
 * never a false "done" over missing nodes.
 */
const restoreCompoundByChild = async (
  q: NamedQuery,
  shouldCancel?: () => boolean
): Promise<void> => {
  if (q.producer.kind !== "compound") return;
  const start = useNamedQueryStore.getState();
  start.setStatus(q.handle, { ...start.status[q.handle], state: "running", enabled: true, error: undefined });
  const failures: string[] = [];
  for (const child of q.producer.children) {
    if (shouldCancel?.()) break;
    const status = useNamedQueryStore.getState().status;
    if (isOnScreen(child, status)) continue;
    const childStatus = status[child.handle];
    if (hasCachedPayload(child.handle, status)) {
      await respawnMaterializations(child, childStatus);
      continue;
    }
    try {
      useNamedQueryStore
        .getState()
        .setStatus(child.handle, { ...childStatus, state: "running", enabled: true, error: undefined });
      await runNamedQuery(child, {
        brain: useGraphStore.getState().brain,
        sourceId: restoreSourceId(child) ?? "",
      });
      const fresh = useNamedQueryStore.getState();
      fresh.setStatus(child.handle, { ...fresh.status[child.handle], state: "done", enabled: true });
    } catch (error) {
      const message = errorMessage(error, "Restore failed");
      failures.push(`${child.label ?? child.handle}: ${message}`);
      useNamedQueryStore.getState().setStatus(child.handle, { state: "error", error: message, enabled: false });
    }
  }
  recomputeCompoundCount(q);
  const latest = useNamedQueryStore.getState();
  const allBack =
    failures.length === 0 && q.producer.children.every((child) => isOnScreen(child, latest.status));
  latest.setStatus(q.handle, {
    ...latest.status[q.handle],
    enabled: true,
    ...(allBack
      ? { state: "done" as const, error: undefined }
      : { state: "error" as const, error: failures[0] ?? "Part of this query could not be restored." }),
  });
};

/** Does this producer (or, for a compound, any of its children) name one of these source ids? */
const producerReferencesAnySource = (producer: Producer, sourceIds: ReadonlySet<string>): boolean => {
  if (producer.kind === "remote") return sourceIds.has(producer.plan.sourceId);
  if (producer.kind === "compound") {
    return producer.children.some((child) => producerReferencesAnySource(child.producer, sourceIds));
  }
  return false;
};

/**
 * A remote query whose connector no longer carries out its operation stays saved and is not run:
 * a Wikidata `load-all:` from an older build, which re-read a graph the server used to keep.
 */
const runsOnItsConnector = (q: NamedQuery): boolean =>
  q.producer.kind !== "remote" ||
  connectorRegistry.get(q.producer.plan.connectorId)?.supportsRemoteOperation(q.producer.plan.operation.kind) !== false;

/** Re-materializes a hydrated workspace's durable generator queries. Fetches fan out per-connector in parallel (bounded, see {@link RESTORE_FETCH_CONCURRENCY}) while brain commits stay serialized; idempotent, one query's failure never blocks the rest. */
export const runSceneRestore = async (
  opts?: RunSceneRestoreOptions
): Promise<void> => {
  nameDatasetsWithUnknownConnector();
  const unknownConnectorSourceIds = hydratedDatasetsWithUnknownConnector().map(({ sourceId }) => sourceId);
  const unavailable = findUnavailableSources();
  // Mark the restore pending BEFORE the first await (the scene mounts the restore
  // from a layout effect so the empty-state card never flashes): dropping missing
  // sources yields to the browser, so it opens a pass of its own first.
  const dropping = unavailable.length > 0;
  if (dropping) useRestoreProgressStore.getState().start(unavailable.length);
  try {
    let stillUnavailable: ReadonlyArray<{ sourceId: string; sourceName: string }> = [];
    if (dropping) {
      stillUnavailable = await recoverOrDropUnavailableSources(unavailable);
      for (let index = 0; index < unavailable.length; index += 1) {
        useRestoreProgressStore.getState().tick();
      }
    }
    await restoreQueries(
      opts,
      new Set([...stillUnavailable.map((source) => source.sourceId), ...unknownConnectorSourceIds])
    );
  } finally {
    if (dropping) useRestoreProgressStore.getState().finish();
  }
};

const restoreQueries = async (
  opts?: RunSceneRestoreOptions,
  unavailableSourceIds?: ReadonlySet<string>
): Promise<void> => {
  const namedStore = useNamedQueryStore.getState();
  // Queries still naming an unavailable source are left exactly as they are (never
  // dispatched, never deleted): this pass has nothing to gain by trying them, and the
  // #111 ruling says a restore never thins out what it couldn't restore.
  const restorable = selectRestorableQueries(namedStore.queries).filter(
    (q) =>
      (!unavailableSourceIds || !producerReferencesAnySource(q.producer, unavailableSourceIds)) &&
      runsOnItsConnector(q)
  );

  if (restorable.length === 0) {
    // Embedded, the vault opens with nothing drawn: a source is loaded only when asked for (ticket 318).
    if (isEmbedded()) return;
    const { attachedSources } = useSceneDataSourceStore.getState();
    for (const source of attachedSources.values()) {
      if (opts?.shouldCancel?.()) return;
      if (unavailableSourceIds?.has(source.sourceId)) continue;
      if (!opts?.force && (source.spawnedKinds.size > 0 || source.status === "loading"))
        continue;
      // A big file opens on its top level (#263): with nothing saved, nothing was asked of it.
      if (!connectorShouldLoadAllOnSceneEntry(source.connectorId, source.sourceId)) continue;
      try {
        await loadAllIntoScene(source.sourceId, source.sourceName);
      } catch (err) {
        console.error(
          `[restoreScene] loadAll failed for ${source.sourceId}:`,
          err
        );
      }
    }
    return;
  }

  // Decide synchronously, against one status snapshot, what each query needs.
  //
  // #61: a `done` status only means the query ran at some point, not that its nodes
  // are on screen. Closing the scene (its X keeps your work) empties the graph but
  // keeps every query and its status, so trusting `done` alone restored nothing. A
  // done query whose nodes are missing comes back from its own cached payload when it
  // has one (no connector call, no network), otherwise it re-runs; a done compound
  // comes back child by child.
  const status = namedStore.status;
  const respawnable: NamedQuery[] = [];
  const compounds: NamedQuery[] = [];
  const candidates: NamedQuery[] = [];
  for (const q of restorable) {
    if (!shouldRunRestorableQueryOnMount(q)) continue;
    // A query running, or done with its nodes on screen, is left alone, unless forced
    // (an explicit import or a share link always re-executes).
    if (!opts?.force) {
      if (useQueryRunStore.getState().isRunning(q.handle)) continue;
      if (statusIsDone(status[q.handle])) {
        if (isOnScreen(q, status)) continue;
        if (q.producer.kind === "compound") {
          compounds.push(q);
          continue;
        }
        if (hasCachedPayload(q.handle, status)) {
          respawnable.push(q);
          continue;
        }
      }
    }
    candidates.push(q);
  }

  // A query kept to respawn waits for the sources it restores after (065) when one of them runs
  // again: respawned first, an opened file's bridges would find no file node and be left out.
  const rerunSources = new Set(candidates.map(restoreSourceId));
  for (const q of [...respawnable]) {
    if (!restoresAfter(q).some((sourceId) => rerunSources.has(sourceId))) continue;
    respawnable.splice(respawnable.indexOf(q), 1);
    candidates.push(q);
  }

  // One progress pass for this run (the empty-state card stays away while it is open).
  // Only a run that opened a pass closes one: a run with nothing to do must never end
  // a pass another run (StrictMode's second mount, a Continue restore) still drains.
  const total = respawnable.length + compounds.length + candidates.length;
  const opened = total > 0;
  if (opened) useRestoreProgressStore.getState().start(total);

  try {
    // Respawns first: they are local and instant, and they can put a re-run
    // candidate's nodes back on screen (a lookup over nodes a load brought in).
    // Only awaited when there is one, so the common path stays synchronous.
    for (const q of inRestoreWaves(respawnable).flat()) {
      if (opts?.shouldCancel?.()) return;
      await respawnMaterializations(q, status[q.handle]);
      useRestoreProgressStore.getState().tick();
    }
    for (const q of compounds) {
      if (opts?.shouldCancel?.()) return;
      await restoreCompoundByChild(q, opts?.shouldCancel);
      useRestoreProgressStore.getState().tick();
    }

    const dispatch = async ({ q, sourceId }: { q: NamedQuery; sourceId: string }) => {
      await dispatchQuery(q, sourceId, opts?.shouldCancel);
      useRestoreProgressStore.getState().tick();
    };

    const restoreWave = async (wave: readonly NamedQuery[]): Promise<void> => {
      // Partition the wave per connector for the fetch pools; a compound with no remote
      // child is evaluated locally in its own pool.
      const pools = new Map<string, { q: NamedQuery; sourceId: string }[]>();
      for (const q of wave) {
        if (!opts?.force && statusIsDone(status[q.handle]) && isOnScreen(q, status)) {
          useRestoreProgressStore.getState().tick();
          continue;
        }
        const sourceId = restoreSourceId(q);
        if (sourceId === null && q.producer.kind !== "compound") {
          useRestoreProgressStore.getState().tick();
          continue;
        }
        const key = sourceId === null ? LOCAL_POOL_KEY : restoreConnectorKey(q, sourceId);
        const pool = pools.get(key);
        const item = { q, sourceId: sourceId ?? "" };
        if (pool) pool.push(item);
        else pools.set(key, [item]);
      }

      // Per-connector pools drain in parallel, each capped at RESTORE_FETCH_CONCURRENCY;
      // brain commits stay globally ordered via the commit funnel regardless of pool.
      await Promise.all(
        Array.from(pools.values(), (items) =>
          runWithConcurrency(items, RESTORE_FETCH_CONCURRENCY, dispatch)
        )
      );
    };

    // Wave by wave (`inRestoreWaves`): a wave starts once the one before it has landed.
    for (const wave of inRestoreWaves(candidates)) {
      if (opts?.shouldCancel?.()) return;
      await restoreWave(wave);
    }
  } finally {
    if (opened) useRestoreProgressStore.getState().finish();
  }
};
