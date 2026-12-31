import { toast } from "sonner";

import { noteGroupVectors } from "./noteGroupSinks";

import { useGraphStore } from "@/entities/brain/store/graphStore";
import { evictRemoteQueryCache } from "@/entities/query/lib/remoteQueryExecutor";
import type { NamedQuery, NamedQueryStatus } from "@/entities/query/model/namedQuery";
import { hasSinksForCount, isNoteGroupsQuery, noteGroupSinks, type NoteGroupsQuery } from "@/entities/query/model/noteGroups";
import { recomputeCompoundCount, useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { holdSelectionPrune } from "@/features/interaction/state/selectionStore";
import { retryNamedQuery } from "@/features/scene/query-explorer/restoreScene";
import { errorMessage } from "@/shared/lib/errors";

const despawn = (nq: NamedQuery, status?: NamedQueryStatus) => {
  const dataSourceStore = useSceneDataSourceStore.getState();

  // A compound's children materialize under their own handles, never the
  // parent's status, so despawn each child's subgraph individually.
  if (nq.producer.kind === "compound") {
    const namedStore = useNamedQueryStore.getState();
    for (const child of nq.producer.children) {
      // Pre-scoped persisted expansions reused the standalone seed id. Preserve
      // that independent query when the expansion is removed; new producers
      // use scoped child ids and never take this compatibility branch.
      const standalone = namedStore.queries.find((query) => query.id === child.id);
      if (standalone && standalone.id !== nq.id && standalone.enabled !== false) continue;
      const childStatus = namedStore.status[child.handle];
      const childSourceId =
        child.producer.kind === "remote" ? child.producer.plan.sourceId : undefined;
      const sourceId =
        childSourceId ??
        childStatus?.materializations?.[0]?.sourceId ??
        status?.materializations?.[0]?.sourceId;
      if (sourceId) dataSourceStore.despawnSubgraph(sourceId, child.id);
    }
    return;
  }

  const materializations = status?.materializations ?? [];
  if (materializations.length > 0) {
    for (const mat of materializations) {
      dataSourceStore.despawnSubgraph(mat.sourceId, nq.id);
    }
    return;
  }

  // Run status is intentionally not persisted. The durable producer plan still
  // names this query's graph claim after a reload, which lets an idle Scene
  // Queries row remove what is presently materialized.
  if (nq.producer.kind === "remote") {
    dataSourceStore.despawnSubgraph(nq.producer.plan.sourceId, nq.id);
  }
};

export const respawn = async (nq: NamedQuery, status?: NamedQueryStatus) => {
  const dataSourceStore = useSceneDataSourceStore.getState();

  // Mirrors despawn's compound branch: respawn each child's own subgraph, then
  // recompute the parent's count or it's left showing stale/zero.
  if (nq.producer.kind === "compound") {
    const namedStore = useNamedQueryStore.getState();
    for (const child of nq.producer.children) {
      const childStatus = namedStore.status[child.handle];
      for (const mat of childStatus?.materializations ?? []) {
        await dataSourceStore.spawnSubgraph(mat.sourceId, child.id, mat.payload);
      }
    }
    recomputeCompoundCount(nq);
    return;
  }

  for (const mat of status?.materializations ?? []) {
    await dataSourceStore.spawnSubgraph(mat.sourceId, nq.id, mat.payload);
  }
};

/**
 * Whether toggling on can replay a cached result. A remote query's cache is its
 * `materializations` (an empty list is a cached empty claim); without one (never run,
 * failed, or forgotten by {@link rerunStructuralQueries}) it has to run again.
 */
const hasCachedResult = (nq: NamedQuery, status: NamedQueryStatus): boolean =>
  nq.producer.kind !== "remote" || status.materializations !== undefined;

/**
 * "Group by meaning" on and off: its sinks go off with it and come back as they were. It sorts the
 * notes again only when the sinks standing are not for its number (it changed while off, or they are
 * gone). One that is on already is an undo's call, which has already put each sink back to its own on or off.
 */
const setNoteGroupsEnabled = async (query: NoteGroupsQuery, enabled: boolean): Promise<void> => {
  const { queries, setEnabled } = useNamedQueryStore.getState();
  const wasOn = query.enabled !== false;
  if (enabled && !hasSinksForCount(query, queries)) {
    try {
      noteGroupVectors(query.producer.datasetId);
    } catch (error) {
      // Before it is switched on, which takes the Scene's other grouping off.
      const message = errorMessage(error, "Could not group these notes by meaning.");
      useNamedQueryStore.getState().setStatus(query.handle, { state: "error", error: message, enabled: wasOn });
      toast.error(message);
      return;
    }
    return retryNamedQuery(query.id);
  }
  setEnabled(query.id, enabled);
  if (enabled !== wasOn) for (const sink of noteGroupSinks(queries, query.id)) setEnabled(sink.id, enabled);
  const { status, setStatus } = useNamedQueryStore.getState();
  if (status[query.handle]) setStatus(query.handle, { ...status[query.handle], enabled });
};

/**
 * Non-destructive on/off for a structural query: toggling off despawns its
 * materialized subgraphs from the scene; toggling on re-ingests the cached
 * payloads, or runs the query again when it has none. The descriptor stays in
 * the store either way.
 */
export const setStructuralEnabled = async (id: string, enabled: boolean): Promise<void> => {
  const namedStore = useNamedQueryStore.getState();
  const nq = namedStore.queries.find((q) => q.id === id);
  if (!nq) return;
  if (isNoteGroupsQuery(nq)) return setNoteGroupsEnabled(nq, enabled);
  const status = namedStore.status[nq.handle];
  namedStore.setEnabled(id, enabled);

  if (!enabled) {
    despawn(nq, status);
    if (status) {
      useNamedQueryStore.getState().setStatus(nq.handle, { ...status, enabled: false });
    }
    return;
  }

  if (!status || !hasCachedResult(nq, status)) {
    await retryNamedQuery(id);
    return;
  }

  await respawn(nq, status);

  // Re-read via a fresh getState(): namedStore above is a pre-respawn snapshot,
  // and merging off it would clobber the count respawn just recomputed.
  const freshStore = useNamedQueryStore.getState();
  const latestStatus = freshStore.status[nq.handle] ?? status;
  freshStore.setStatus(nq.handle, {
    ...latestStatus,
    enabled,
  });
  if (nq.producer.kind === "sink") {
    useSemanticQueryResultStore.getState().setEnabled(id, enabled);
  }
};

/**
 * Run queries again because their source changed under them: an imported Dataset read
 * again in place (#144). Their cached fetches are dropped first. Each enabled query leaves
 * the Scene, then runs fresh, one after another; all of them leave before any runs, so a
 * node two of them share is built again from the new read rather than merged into its old
 * attributes. A switched-off query forgets its cached result, so switching it on runs it
 * instead of replaying a payload the source no longer gives. Ids, handles, `enabled` and
 * labels stay as they were, and so does the selection, less the nodes that did not come back.
 */
export const rerunStructuralQueries = async (ids: readonly string[]): Promise<void> => {
  const found = ids.flatMap((id) => useNamedQueryStore.getState().queries.find((q) => q.id === id) ?? []);
  const enabled = found.filter((nq) => nq.enabled !== false);
  for (const nq of found) {
    if (nq.producer.kind === "remote") evictRemoteQueryCache(nq.producer.plan);
    if (nq.enabled !== false || !useNamedQueryStore.getState().status[nq.handle]) continue;
    useNamedQueryStore.getState().setStatus(nq.handle, { enabled: false });
  }
  // The nodes are back once the queries have run, so a picked one stays picked in between.
  const release = holdSelectionPrune((nodeId) => useGraphStore.getState().brain.graph.hasNode(nodeId));
  try {
    for (const nq of enabled) despawn(nq, useNamedQueryStore.getState().status[nq.handle]);
    for (const nq of enabled) await retryNamedQuery(nq.id);
  } finally {
    release();
  }
};

/** Despawn (if currently spawned) and drop the descriptor entirely. */
export const removeStructuralQuery = (id: string) => {
  const namedStore = useNamedQueryStore.getState();
  const nq = namedStore.queries.find((q) => q.id === id);
  if (nq) {
    const status = namedStore.status[nq.handle];
    if (status && status.enabled !== false) despawn(nq, status);
    // They leave with it (`namedQueryStore`); their scores are here.
    for (const sink of noteGroupSinks(namedStore.queries, id)) useSemanticQueryResultStore.getState().remove(sink.id);
    namedStore.removeByHandle(nq.handle);
  }
  useSemanticQueryResultStore.getState().remove(id);
};
