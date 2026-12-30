import { create } from "zustand";

import { compoundResultNodeIds } from "@/entities/query/lib/compoundResultNodeIds";
import { payloadEdgeKeys, queryResultEdgeKeys, withEdgeKeys } from "@/entities/query/lib/queryResultRegistry";
import {
  queryResultRegistry,
  registerProducerResult,
} from "@/entities/query/lib/queryResultRegistryStore";
import { findQueryWhere } from "@/entities/query/lib/queryTree";
import { collectQueryRefs } from "@/entities/query/model/collectQueryRefs";
import { newGroupingId } from "@/entities/query/model/groupingIds";
import { freezeLiveReferences } from "@/entities/query/model/liveGrouping";
import {
  normalizeHandle,
  resultIdForNamedQuery,
  type NamedQuery,
  type NamedQueryStatus,
  type NamedQueryStatusPatch,
} from "@/entities/query/model/namedQuery";
import { noteGroupSinks } from "@/entities/query/model/noteGroups";
import { withOneGrouping } from "@/entities/query/model/oneGrouping";
import { useQueryRunStore } from "@/entities/query/store/queryRunStore";

interface NamedQueryStoreState {
  queries: NamedQuery[];
  /** Run status keyed by normalized handle. */
  status: Record<string, NamedQueryStatus>;
  /**
   * Insert or replace by id; handle is normalized + uniqueness-enforced. A query that references
   * the live Group by is stored with a frozen copy of it, and rewritten to read the copy (R16).
   */
  upsert: (query: NamedQuery) => void;
  /**
   * `upsert` for each query, after removing the ids in `removeIds`, as ONE store write (one undo
   * step, one notification). No write when nothing would change.
   */
  upsertMany: (queries: readonly NamedQuery[], removeIds?: readonly string[]) => void;
  removeByHandle: (handle: string) => void;
  /** Edit a query's display label only — never touches the stable handle. */
  setLabel: (id: string, label: string) => void;
  byHandle: (handle: string) => NamedQuery | undefined;
  setStatus: (handle: string, status: NamedQueryStatusPatch) => void;
  /** Replace the entire list (snapshot/timeline restore). */
  setAll: (queries: NamedQuery[]) => void;
  clear: () => void;
  
  // Unified visual actions
  setEnabled: (id: string, enabled: boolean) => void;
  setAction: (id: string, action: NamedQuery["action"]) => void;
  updateParams: (id: string, params: Partial<NonNullable<NamedQuery["params"]>>) => void;
  setActiveQuery: (id: string | null) => void;
}

const sameQuery = (a: NamedQuery, b: NamedQuery): boolean =>
  a.id === b.id &&
  a.handle === b.handle &&
  a.label === b.label &&
  a.resultId === b.resultId &&
  a.origin === b.origin &&
  a.action === b.action &&
  a.enabled === b.enabled &&
  a.transient === b.transient &&
  // Durable layer/selection fields: without these, an `upsert` that only flips
  // `active`/`labelsEnabled`/`role`/`parentId` would be silently dropped as a no-op.
  a.role === b.role &&
  a.active === b.active &&
  a.labelsEnabled === b.labelsEnabled &&
  a.parentId === b.parentId &&
  JSON.stringify(a.params) === JSON.stringify(b.params) &&
  JSON.stringify(a.producer) === JSON.stringify(b.producer);

/** Compound children execute and hold status despite not being top-level rows. */
const findQueryByHandle = (queries: readonly NamedQuery[], handle: string): NamedQuery | undefined =>
  findQueryWhere(queries, (query) => query.handle === handle);

/**
 * The one place a remote query's registered result is re-derived from its stored
 * respawn claim (`status.materializations`), shared by `setStatus` and
 * `setEnabled` so the two can never drift.
 *
 * PG4: the claim is not the result set. A run whose payload was entirely already
 * in the scene stores a defined-but-empty claim (DX24, see `runNamedQuery`), and
 * every later status write spreads that same empty claim forward. Re-deriving
 * from it would erase the node ids the run itself registered, leaving the Scene
 * Queries row reading "done, 0 nodes" beside nodes the user can see. An empty
 * derivation carries no information, so it never overwrites a live result. A
 * result that is genuinely empty is registered as empty by its own run and so is
 * unaffected by this guard.
 *
 * This is NOT the "idempotent empty-replay guard" that `queryResultRegistry.register`
 * warns against (queryResultRegistryStore.ts:40-44), and it does not weaken it:
 * `register()` still replaces unconditionally, and the compound path that comment
 * protects (a union collapsing to 0 must clear) writes through
 * `recomputeCompoundCount` below, not through this helper. What is guarded here is
 * one narrow thing — a *respawn claim* standing in for a result set — and only for
 * `producer.kind === "remote"`. Note the guard suppresses the overwrite only: with
 * no live result to protect, an empty claim still registers an empty record.
 */
const syncRemoteQueryResult = (
  query: NamedQuery,
  status: NamedQueryStatus | undefined
): void => {
  if (query.producer.kind !== "remote") return;
  const resultId = resultIdForNamedQuery(query);
  const sourceId = query.producer.plan.sourceId;
  const nodeIds = new Set<string>();
  for (const materialization of status?.materializations ?? []) {
    for (const node of materialization.payload.nodes) {
      nodeIds.add(String(node.id));
    }
  }
  if (nodeIds.size === 0 && (queryResultRegistry.get(resultId)?.nodeIds.size ?? 0) > 0) {
    return;
  }
  registerProducerResult(
    {
      kind: "materialization",
      resultId,
      sourceId,
      materializationId: query.id,
      nodeIds,
      ...withEdgeKeys(payloadEdgeKeys((status?.materializations ?? []).map((materialization) => materialization.payload))),
    },
    { producerKind: "remote", sourceId }
  );
};

/**
 * #123 fix round 1: the Grouping enable stamp. Every write here that switches a Grouping line
 * on (creating it, `setEnabled(id, true)`, an `upsert` that turns it back on) gives it the next
 * number, whatever called it: the Grouping commands, the plain on/off switch, a Block, undo.
 * `resolveGroupingFlagHolders` hands a switch two enabled lines claim to the higher stamp, so
 * the line the user switched on last is the one that arranges or outlines. The stamp lives on
 * the producer, so it saves with the line; the counter only ever climbs above every stamp seen.
 */
let lastGroupingEnableSeq = 0;

const isOn = (query: { enabled?: boolean }): boolean => query.enabled !== false;

const noteGroupingSeq = (query: NamedQuery): void => {
  if (query.producer.kind === "grouping" && query.producer.enabledSeq !== undefined) {
    lastGroupingEnableSeq = Math.max(lastGroupingEnableSeq, query.producer.enabledSeq);
  }
};

const stampGrouping = (query: NamedQuery, enabledSeq: number): NamedQuery =>
  query.producer.kind === "grouping"
    ? { ...query, producer: { ...query.producer, enabledSeq } }
    : query;

/**
 * `next` as written over `previous` (absent for a new line): stamped when this write switches
 * a Grouping on; a line that stays on keeps its stamp; a line coming back with a stamp of its
 * own (undo of a delete) keeps that one.
 */
const withGroupingStamp = (next: NamedQuery, previous: NamedQuery | undefined): NamedQuery => {
  if (next.producer.kind !== "grouping") return next;
  noteGroupingSeq(next);
  if (!isOn(next)) return next;
  if (previous ? !isOn(previous) : next.producer.enabledSeq === undefined) {
    return stampGrouping(next, ++lastGroupingEnableSeq);
  }
  const kept = previous?.producer.kind === "grouping" ? previous.producer.enabledSeq : undefined;
  return next.producer.enabledSeq === undefined && kept !== undefined ? stampGrouping(next, kept) : next;
};


/** `queries` with `query` inserted or replaced by id, handle normalized and stamped; the same array when nothing changes. */
const insertQuery = (queries: NamedQuery[], query: NamedQuery): NamedQuery[] => {
  const handle = normalizeHandle(query.handle);
  // Drop any *other* entry already holding this handle, then insert/replace by id.
  const withoutHandleClash = queries.filter((q) => q.id === query.id || q.handle !== handle);
  const index = withoutHandleClash.findIndex((q) => q.id === query.id);
  const normalized: NamedQuery = withGroupingStamp(
    { ...query, handle },
    index === -1 ? undefined : withoutHandleClash[index]
  );
  if (index === -1) return [...withoutHandleClash, normalized];
  if (withoutHandleClash.length === queries.length && sameQuery(withoutHandleClash[index], normalized)) {
    return queries;
  }
  const next = withoutHandleClash.slice();
  next[index] = normalized;
  return next;
};

/**
 * `queries` with `incoming` inserted or replaced by id, handle normalized and stamped; the same
 * array comes back when nothing would change. A reference to the live Group by is frozen first:
 * the copy it needs (new, or the one already holding the live spec) is written in the same pass.
 */
const writeQuery = (queries: NamedQuery[], incoming: NamedQuery): NamedQuery[] => {
  const { query, copy } = freezeLiveReferences(queries, incoming, newGroupingId);
  return withOneGrouping(queries, insertQuery(copy ? insertQuery(queries, copy) : queries, query));
};

/**
 * The state with the query holding `handle` taken out: its run status gone, its run flag cleared,
 * and every remaining query still reading its result flagged with the dangling-reference error.
 * A "Group by meaning" takes the sinks it placed with it.
 */
const withoutQuery = <S extends { queries: NamedQuery[]; status: Record<string, NamedQueryStatus> }>(
  state: S,
  handle: string
): S => {
  const normalized = normalizeHandle(handle);
  const removed = state.queries.find((q) => q.handle === normalized);
  if (!removed) return state;
  const status = { ...state.status };
  delete status[normalized];
  // Deleting mid-run bypasses `setStatus`, so clear the ephemeral run flag directly or a
  // later success-clear (gated on the query existing) leaves a ghost "running" row.
  useQueryRunStore.getState().clearRunning(normalized);

  // Any remaining query whose producer still points at the removed result id can no
  // longer resolve; flip its status to error so the row's existing error pip surfaces it.
  const removedResultId = resultIdForNamedQuery(removed);
  const remaining = state.queries.filter((q) => q.handle !== normalized);
  for (const q of remaining) {
    if (q.producer.kind !== "pipeline") continue;
    const refs = collectQueryRefs(q.producer.source, q.producer.effectors);
    if (refs.has(removedResultId)) {
      // Run-state is ephemeral (queryRunStore); the dangling-ref error is
      // carried by `status.error` alone — the row's error pip reads it.
      status[q.handle] = {
        error: `references deleted query @${normalized}`,
      };
    }
  }

  const next = { ...state, queries: remaining, status };
  if (removed.producer.kind !== "noteGroups") return next;
  return noteGroupSinks(remaining, removed.id).reduce((rest, sink) => withoutQuery(rest, sink.handle), next);
};

/**
 * Authoritative list of named, reusable queries. Handles are normalized and unique: re-using
 * one replaces the prior entry, so `@handle` always resolves to exactly one query.
 */
export const useNamedQueryStore = create<NamedQueryStoreState>((set, get) => ({
  queries: [],
  status: {},
  upsert: (query) =>
    set((state) => {
      const queries = writeQuery(state.queries, query);
      return queries === state.queries ? state : { queries };
    }),
  upsertMany: (incoming, removeIds = []) =>
    set((state) => {
      let next = state;
      for (const id of removeIds) {
        const handle = next.queries.find((q) => q.id === id)?.handle;
        if (handle !== undefined) next = withoutQuery(next, handle);
      }
      let queries = next.queries;
      for (const query of incoming) queries = writeQuery(queries, query);
      return queries === state.queries ? state : { queries, status: next.status };
    }),
  removeByHandle: (handle) => set((state) => withoutQuery(state, handle)),
  setLabel: (id, label) =>
    set((state) => {
      const index = state.queries.findIndex((q) => q.id === id);
      if (index === -1 || state.queries[index].label === label) return state;
      const next = state.queries.slice();
      next[index] = { ...next[index], label };
      return { queries: next };
    }),
  byHandle: (handle) => {
    const normalized = normalizeHandle(handle);
    return get().queries.find((q) => q.handle === normalized);
  },
  setStatus: (handle, patch) => {
    const normalized = normalizeHandle(handle);
    // Route the run-lifecycle signal to the ephemeral run store, then STRIP it
    // so it never lands on the stored (never-persisted) NamedQueryStatus. Every
    // markRunning is paired with a clear because both terminals clear.
    const { state: runState, ...status } = patch;
    if (runState === "running") {
      useQueryRunStore.getState().markRunning(normalized);
    } else if (runState === "done" || runState === "error") {
      useQueryRunStore.getState().clearRunning(normalized);
    }
    set((state) => {
      const query = findQueryByHandle(state.queries, normalized);
      if (query && query.producer.kind === "remote") {
        if (status.enabled === false) {
          queryResultRegistry.remove(resultIdForNamedQuery(query));
        } else {
          syncRemoteQueryResult(query, status);
        }
      }
      return {
        status: { ...state.status, [normalized]: status },
      };
    });
  },
  setAll: (queries) => {
    queryResultRegistry.clear();
    // Saved stamps are kept; a Grouping saved without one is stamped in list order, above them.
    queries.forEach(noteGroupingSeq);
    return set({
      // A Workspace saved while both kinds of grouping could be on loads with one.
      queries: withOneGrouping([], queries.map((q) => {
        const normalized = { ...q, handle: normalizeHandle(q.handle) };
        return normalized.producer.kind === "grouping" && normalized.producer.enabledSeq === undefined
          ? stampGrouping(normalized, ++lastGroupingEnableSeq)
          : normalized;
      })),
    });
  },
  clear: () => {
    queryResultRegistry.clear();
    set({ queries: [], status: {} });
  },
  setEnabled: (id, enabled) =>
    set((state) => {
      const index = state.queries.findIndex((q) => q.id === id);
      if (index === -1 || state.queries[index].enabled === enabled) return state;
      const next = state.queries.slice();
      const query = withGroupingStamp({ ...next[index], enabled }, next[index]);
      next[index] = query;

      // Sync enabled state with registry
      if (!enabled) {
        queryResultRegistry.remove(resultIdForNamedQuery(query));
      } else {
        const status = state.status[query.handle];
        // No status means nothing has run yet: leave the result plane alone
        // rather than registering an empty record for a query with no claim.
        if (status) syncRemoteQueryResult(query, status);
      }

      return { queries: enabled ? withOneGrouping(state.queries, next) : next };
    }),
  setAction: (id, action) =>
    set((state) => {
      const index = state.queries.findIndex((q) => q.id === id);
      if (index === -1 || state.queries[index].action === action) return state;
      const next = state.queries.slice();
      next[index] = { ...next[index], action };
      return { queries: next };
    }),
  updateParams: (id, params) =>
    set((state) => {
      const index = state.queries.findIndex((q) => q.id === id);
      if (index === -1) return state;
      const q = state.queries[index];
      const nextParams = { ...q.params, ...params };
      if (JSON.stringify(q.params) === JSON.stringify(nextParams)) return state;
      const next = state.queries.slice();
      next[index] = { ...q, params: nextParams };
      return { queries: next };
    }),
  setActiveQuery: (id) =>
    set((state) => {
      const currentActiveIndex = state.queries.findIndex((q) => q.active === true);
      const currentActiveId = currentActiveIndex !== -1 ? state.queries[currentActiveIndex].id : null;
      if (currentActiveId === id) return state;

      const next = state.queries.slice();
      if (currentActiveIndex !== -1) {
        next[currentActiveIndex] = { ...next[currentActiveIndex], active: false };
      }
      if (id !== null) {
        const nextActiveIndex = next.findIndex((q) => q.id === id);
        if (nextActiveIndex !== -1) {
          next[nextActiveIndex] = { ...next[nextActiveIndex], active: true };
        }
      }
      return { queries: next };
    }),
}));

/**
 * The one recompute site for a compound query's own `status.count`: unions its children's
 * registered result sets so both `runNamedQuery` and the restore/respawn seam share one
 * derivation instead of each hand-rolling it (which had let the parent's count go stale).
 *
 * Node-id derivation (the expand-leaf-vs-seed nuance, the registry union, and the
 * materialization-payload fold-in) is `compoundResultNodeIds` — this used to be a
 * hand-rolled, near-identical copy of that same logic before task 09's fix round 1.
 */
export const recomputeCompoundCount = (parent: NamedQuery): number | undefined => {
  if (parent.producer.kind !== "compound") return undefined;

  const store = useNamedQueryStore.getState();
  const nodeIds = new Set(compoundResultNodeIds(parent, store.status));
  // The children's links, so `@handle` of a compound carries them as a child's does (#234).
  const edgeKeys = new Set<string>();
  for (const child of parent.producer.children) {
    for (const key of queryResultEdgeKeys(resultIdForNamedQuery(child))) edgeKeys.add(key);
  }

  registerProducerResult(
    { kind: "pipeline", resultId: resultIdForNamedQuery(parent), nodeIds, ...withEdgeKeys(edgeKeys) },
    { producerKind: "compound" }
  );

  const prevStatus = store.status[normalizeHandle(parent.handle)];
  // `state: "done"` routes through setStatus → clearRunning(parent), then is
  // stripped; the stored status keeps only the run-state-free fields + count.
  store.setStatus(parent.handle, {
    ...prevStatus,
    state: "done",
    count: nodeIds.size,
  });

  return nodeIds.size;
};

