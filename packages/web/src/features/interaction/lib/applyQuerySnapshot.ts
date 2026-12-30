import { groupingSpecKey, paintsNodes, sameFold, sameGroupColors } from "@/entities/query/model/grouping";
import {
  statusHasError,
  type NamedQuery,
  type NamedQueryStatus,
} from "@/entities/query/model/namedQuery";
import { sameNoteGroups } from "@/entities/query/model/noteGroups";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useQueryRunStore } from "@/entities/query/store/queryRunStore";
import { retryNamedQuery } from "@/features/scene/query-explorer/restoreScene";
import {
  removeStructuralQuery,
  setStructuralEnabled,
} from "@/features/scene/query-explorer/structuralQueryControls";

/**
 * A query as the undo history (#74) remembers it: its definition, plus the run
 * status it had, keyed by handle (its own and, for a compound, its children's).
 * The status is what lets a restore respawn the cached result instead of
 * fetching it again, the guarantee the old one-slot delete undo gave.
 */
export interface QueryAtRest {
  query: NamedQuery;
  statuses: Record<string, NamedQueryStatus>;
}

/** One query and the state to bring it to. `state: undefined` means "should not exist". */
export interface QueryTarget {
  id: string;
  state: QueryAtRest | undefined;
}

/**
 * The caller's fence around every write this module makes to the query list.
 * The history passes one that stops it recording its own replay.
 */
export type QueryWriteFence = (write: () => void) => void;

const unfenced: QueryWriteFence = (write) => write();

const handlesOf = (query: NamedQuery, into: string[] = []): string[] => {
  into.push(query.handle);
  if (query.producer.kind === "compound") {
    for (const child of query.producer.children) handlesOf(child, into);
  }
  return into;
};

/** Snapshot `query` together with the statuses a later restore needs. */
export const captureQueryAtRest = (
  query: NamedQuery,
  status: Readonly<Record<string, NamedQueryStatus>>,
): QueryAtRest => {
  const statuses: Record<string, NamedQueryStatus> = {};
  for (const handle of handlesOf(query)) {
    const entry = status[handle];
    if (entry) statuses[handle] = entry;
  }
  return { query: { ...query }, statuses };
};

/** `enabled` absent means on (`namedQuery.ts`'s own doc on the field). */
const isEnabled = (query: { enabled?: boolean }): boolean => query.enabled !== false;

const isFetchable = (query: NamedQuery): boolean =>
  query.producer.kind === "remote" || query.producer.kind === "compound";

/**
 * An appearance row (hide, pin, label...) is switched with a plain enabled flip,
 * exactly like the Scene Queries panel's `setRowEnabled` does; it has nothing to
 * despawn or fetch.
 */
const isAppearance = (query: NamedQuery): boolean => query.action !== undefined;

const findLive = (id: string): NamedQuery | undefined =>
  useNamedQueryStore.getState().queries.find((query) => query.id === id);

/** Same rule as the timeline's `hasCachedPayload`: a compound's payload lives on its children. */
const hasCachedPayload = (query: NamedQuery): boolean => {
  const { status } = useNamedQueryStore.getState();
  if (query.producer.kind === "compound") {
    return query.producer.children.some(
      (child) => (status[child.handle]?.materializations?.length ?? 0) > 0,
    );
  }
  return (status[query.handle]?.materializations?.length ?? 0) > 0;
};

/** A status a finished run writes: a result, a count or an error. A "running" stamp has none. */
const hasLanded = (status: NamedQueryStatus | undefined): boolean =>
  status !== undefined &&
  (status.materializations !== undefined || status.count !== undefined || status.error !== undefined);

const isAwaitingResult = (query: NamedQuery): boolean => {
  const run = useQueryRunStore.getState();
  if (handlesOf(query).some((handle) => run.isRunning(handle))) return true;
  return (
    isFetchable(query) &&
    isEnabled(query) &&
    !hasLanded(useNamedQueryStore.getState().status[query.handle])
  );
};

const pendingCleanups = new Map<string, () => void>();

/** Test-only: drop every pending late cleanup. */
export const __resetApplyQuerySnapshotForTest = (): void => {
  for (const stop of [...pendingCleanups.values()]) stop();
};

/**
 * `runNamedQuery` has no "does my query still exist" check after its fetch, so
 * a query removed while its fetch is in flight would still have its result
 * spawned when the fetch lands, leaving nodes on screen that no row accounts
 * for. When the result lands for a query that is still gone, it is removed
 * through the same seam as any delete (briefly re-registered so
 * `removeStructuralQuery` can find it, inside the caller's fence).
 */
const removeWhenResultLands = (query: NamedQuery, fence: QueryWriteFence): void => {
  pendingCleanups.get(query.id)?.();
  const stop = () => {
    unsubscribe();
    pendingCleanups.delete(query.id);
  };
  const unsubscribe = useNamedQueryStore.subscribe((state, prev) => {
    const landed = state.status[query.handle];
    if (landed === prev.status[query.handle] || !hasLanded(landed)) return;
    stop();
    // Out of the store's notify loop before writing to it again.
    queueMicrotask(() => {
      if (findLive(query.id)) return; // brought back meanwhile: the result is its own again
      fence(() => {
        useNamedQueryStore.getState().upsert(query);
        removeStructuralQuery(query.id);
      });
    });
  });
  pendingCleanups.set(query.id, stop);
};

const removeQuery = (id: string, fence: QueryWriteFence): void => {
  const live = findLive(id);
  if (!live) return;
  const awaiting = isAwaitingResult(live);
  removeStructuralQuery(id);
  if (awaiting) removeWhenResultLands(live, fence);
};

const switchOff = (query: NamedQuery): void => {
  if (isAppearance(query)) {
    useNamedQueryStore.getState().setEnabled(query.id, false);
    return;
  }
  // Synchronous in effect: the disable branch never awaits.
  void setStructuralEnabled(query.id, false);
};

/**
 * Respawn (or, with nothing cached or an errored status, re-fetch) one query
 * whose descriptor phase 1 already switched on. Same lever choice as the
 * timeline's `enableHandle`.
 */
const materialize = (query: NamedQuery): Promise<void> => {
  const status = useNamedQueryStore.getState().status[query.handle];
  if (isFetchable(query) && (statusHasError(status) || !hasCachedPayload(query))) {
    return retryNamedQuery(query.id);
  }
  return setStructuralEnabled(query.id, true);
};

/**
 * Brings each listed query to its listed state. Queries that are not listed are
 * never read or written, so selection, previews and collapse/cleanup machinery
 * can never be removed or resurrected by an undo.
 *
 * Two phases, and the split is load-bearing for the history:
 * 1. Every write to the query LIST (removals, switch-offs, re-inserts, switch-ons)
 *    happens synchronously, inside `fence`, before this function returns. The
 *    history fences exactly this and can therefore never record its own replay,
 *    nor swallow anyone else's write.
 * 2. Materialization (respawning cached results, or re-fetching) runs after, one
 *    query at a time, like the timeline's reconcile: concurrent ingests are what
 *    `runNamedQuery`'s commit funnel exists to prevent. By then each descriptor is
 *    already on, so the seams' own `setEnabled` at most spells an absent `enabled`
 *    out as `true`; each call's synchronous part still runs inside `fence`, so even
 *    that is never recorded. A query the user removed or switched off in the
 *    meantime is skipped.
 *
 * Order: removals go dependents-first (reverse store order), re-inserts go in
 * the given order (the history passes store order, which is parent-first), so
 * the store's dangling-reference guard never flags a query that is about to go
 * or come back.
 */
export const applyQuerySnapshot = (
  targets: readonly QueryTarget[],
  { mutate = unfenced }: { mutate?: QueryWriteFence } = {},
): Promise<void> => {
  const toMaterialize: string[] = [];

  mutate(() => {
    const liveOrder = new Map(
      useNamedQueryStore.getState().queries.map((query, index) => [query.id, index]),
    );

    const removals = targets
      .filter((target) => target.state === undefined && liveOrder.has(target.id))
      .sort((a, b) => liveOrder.get(b.id)! - liveOrder.get(a.id)!);
    for (const { id } of removals) removeQuery(id, mutate);

    // A Grouping line that sorts by other keys now takes back the keys, scope and label it had
    // (#211); its switches and its on/off state stay as they are, the passes below handle those.
    for (const { id, state } of targets) {
      const live = findLive(id);
      if (!state || !live || live.producer.kind !== "grouping" || state.query.producer.kind !== "grouping") continue;
      if (groupingSpecKey(live.producer) === groupingSpecKey(state.query.producer)) continue;
      const { keys, scope } = state.query.producer;
      const { scope: _liveScope, ...producer } = live.producer;
      useNamedQueryStore.getState().upsert({
        ...live,
        label: state.query.label,
        producer: { ...producer, keys, ...(scope ? { scope } : {}) },
      });
    }

    // A "Group by meaning" with another number or other groups takes back the ones it had. The sinks
    // of each are queries of their own, removed above and put back below.
    for (const { id, state } of targets) {
      const live = findLive(id);
      if (!state || !live || live.producer.kind !== "noteGroups" || state.query.producer.kind !== "noteGroups") continue;
      if (sameNoteGroups(live.producer, state.query.producer)) continue;
      useNamedQueryStore.getState().upsert({ ...live, producer: state.query.producer });
    }

    // A Grouping line whose "Colour nodes" now reads the other way takes back what it read.
    for (const { id, state } of targets) {
      const live = findLive(id);
      if (!state || !live || live.producer.kind !== "grouping" || state.query.producer.kind !== "grouping") continue;
      if (paintsNodes(live.producer) === paintsNodes(state.query.producer)) continue;
      const { paintNodes: _livePaint, ...producer } = live.producer;
      const paintNodes = state.query.producer.paintNodes;
      useNamedQueryStore.getState().upsert({
        ...live,
        producer: paintNodes === undefined ? producer : { ...producer, paintNodes },
      });
    }

    // A Grouping line whose Group colours changed takes back the colours it had (only those).
    for (const { id, state } of targets) {
      const live = findLive(id);
      if (!state || !live || live.producer.kind !== "grouping" || state.query.producer.kind !== "grouping") continue;
      if (sameGroupColors(live.producer, state.query.producer)) continue;
      const { groupColors: _liveColors, ...producer } = live.producer;
      const groupColors = state.query.producer.groupColors;
      useNamedQueryStore.getState().upsert({
        ...live,
        producer: groupColors === undefined ? producer : { ...producer, groupColors },
      });
    }

    // A Grouping line whose fold changed takes back the fold it had (only that). After the keys
    // above, so undoing a regroup, which cleared the fold, brings the fold back with the keys.
    for (const { id, state } of targets) {
      const live = findLive(id);
      if (!state || !live || live.producer.kind !== "grouping" || state.query.producer.kind !== "grouping") continue;
      if (sameFold(live.producer.fold, state.query.producer.fold)) continue;
      const { fold: _liveFold, ...producer } = live.producer;
      const fold = state.query.producer.fold;
      useNamedQueryStore.getState().upsert({
        ...live,
        producer: fold === undefined ? producer : { ...producer, fold },
      });
    }

    for (const { id, state } of targets) {
      const live = findLive(id);
      if (!state || !live || isEnabled(state.query) || !isEnabled(live)) continue;
      switchOff(live);
    }

    for (const { id, state } of targets) {
      if (!state || findLive(id)) continue;
      const store = useNamedQueryStore.getState();
      store.upsert(state.query);
      for (const [handle, status] of Object.entries(state.statuses)) store.setStatus(handle, status);
      if (isEnabled(state.query) && !isAppearance(state.query)) toMaterialize.push(id);
    }

    for (const { id, state } of targets) {
      const live = findLive(id);
      if (!state || !live || !isEnabled(state.query) || isEnabled(live)) continue;
      useNamedQueryStore.getState().setEnabled(id, true);
      if (!isAppearance(live)) toMaterialize.push(id);
    }
  });

  return (async () => {
    for (const id of toMaterialize) {
      const live = findLive(id);
      if (!live || !isEnabled(live)) continue;
      let done: Promise<void> = Promise.resolve();
      mutate(() => {
        done = materialize(live);
      });
      await done;
    }
  })();
};
