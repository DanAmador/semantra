import { useCallback, useEffect, useMemo, useRef } from "react";

import { useGraphEvents, useGraphStore } from "@/entities/brain/store";
import { type ProjectionMode } from "@/entities/query/lib/projection/projectionBounds";
import { useSelectionProjections } from "@/entities/query/lib/projection/queryProjectionParams";
import type { Source } from "@/entities/query/model/derivedQuery";
import { resultIdForNamedQuery, type NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { evaluatePipelineCached } from "@/features/scene/derivation/pipelineResolvers";
import { useQueryRegistry } from "@/features/scene/query-explorer/registry/useQueryRegistry";
import { useCoalescedCallback } from "@/shared/lib/useCoalescedCallback";
import { useProjectionFocusStore } from "@/shared/store/projectionFocusStore";

/** The global (navbar) projection's binding/focus key — kept stable for tests. */
const PROJECTION_QUERY_ID = "system-projection-dimming";

/** Stable id prefix of the transient projection queries in the main derivation pass. */
const SYSTEM_PROJECTION_ID_PREFIX = "system:projection:";
const SYSTEM_PROJECTION_DIM_QUERY_ID = `${SYSTEM_PROJECTION_ID_PREFIX}dim`;
const SYSTEM_PROJECTION_HIDE_QUERY_ID = `${SYSTEM_PROJECTION_ID_PREFIX}hide`;

interface ProjectionSourceSpec {
  hops: number;
  mode: "dim" | "hide";
  nodeIds: string[];
}

/** Registered projection sources (global navbar + per-row overrides), by focus key. */
const projectionSources = new Map<string, ProjectionSourceSpec>();

const positiveNeighborhood = (spec: ProjectionSourceSpec): Source => ({
  kind: "derive",
  source: { kind: "byId", ids: spec.nodeIds },
  effectors: [{ kind: "neighbors", depth: spec.hops, direction: "both" }],
});

/** Reconciles the one transient projection query against registered sources: kept set is the union of every source's neighborhood, hide beats dim globally, flowing through the normal dim/hide binding pathway. */
const reconcileProjectionQueries = () => {
  const namedStore = useNamedQueryStore.getState();
  const removeIfPresent = (id: string) => {
    const q = namedStore.queries.find((x) => x.id === id);
    if (q) namedStore.removeByHandle(q.handle);
  };

  if (projectionSources.size === 0) {
    removeIfPresent(SYSTEM_PROJECTION_DIM_QUERY_ID);
    removeIfPresent(SYSTEM_PROJECTION_HIDE_QUERY_ID);
    return;
  }

  const specs = [...projectionSources.values()];
  const anyHide = specs.some((s) => s.mode === "hide");
  const id = anyHide ? SYSTEM_PROJECTION_HIDE_QUERY_ID : SYSTEM_PROJECTION_DIM_QUERY_ID;
  const staleId = anyHide ? SYSTEM_PROJECTION_DIM_QUERY_ID : SYSTEM_PROJECTION_HIDE_QUERY_ID;
  removeIfPresent(staleId);

  const neighborhoods = specs.map(positiveNeighborhood);
  const union: Source =
    neighborhoods.length === 1 ? neighborhoods[0]! : { kind: "or", sources: neighborhoods };

  namedStore.upsert({
    id,
    handle: id,
    origin: "system",
    role: "system-projection",
    transient: true,
    action: anyHide ? "hide" : "dim",
    target: "nodes",
    producer: {
      kind: "pipeline",
      source: { kind: "not", source: union },
      effectors: [],
    },
  });
};

interface ApplyProjectionSourceOptions {
  /** Focus-set key this source owns. */
  focusKey: string;
  enabled: boolean;
  hops: number;
  mode: ProjectionMode;
  /** The seed nodes whose N-hop neighborhood is kept in focus. */
  nodeIds: string[];
}

/** Applies one projection source (global selection or per-row override); painters read the resulting brain attributes, never a focus set directly. */
export const applyProjectionSource = ({
  focusKey,
  enabled,
  hops,
  mode,
  nodeIds,
}: ApplyProjectionSourceOptions) => {
  const focusStore = useProjectionFocusStore.getState();

  if (!enabled || mode === "off" || nodeIds.length === 0 || mode !== "dim" && mode !== "hide") {
    projectionSources.delete(focusKey);
    focusStore.clearSource(focusKey);
    reconcileProjectionQueries();
    return;
  }

  const spec: ProjectionSourceSpec = { hops, mode, nodeIds };
  projectionSources.set(focusKey, spec);
  reconcileProjectionQueries();

  // Read-model for sim/raycast/stats consumers (shared pipeline cache — the
  // main pass resolves the same positive neighborhood inside `not(...)`).
  const brain = useGraphStore.getState().brain;
  const targets = evaluatePipelineCached(brain, positiveNeighborhood(spec), []);
  focusStore.setFocusSource(focusKey, new Set(targets.nodes), mode);
};

/** Tear down one projection source (and its query contribution) by key. */
export const clearProjectionSource = (focusKey: string) => {
  if (!projectionSources.has(focusKey)) {
    useProjectionFocusStore.getState().clearSource(focusKey);
    return;
  }
  projectionSources.delete(focusKey);
  useProjectionFocusStore.getState().clearSource(focusKey);
  reconcileProjectionQueries();
};

/** Tear down every projection source + query (tests / world reset). */
export const clearAllProjectionSources = () => {
  projectionSources.clear();
  useProjectionFocusStore.getState().clearAllSources();
  reconcileProjectionQueries();
};

export const useProjectionQuerySync = () => {
  // Per-row projection overrides + the resolved node ids for each live row.
  const overrides = useSelectionProjections();
  const registry = useQueryRegistry();
  // A logical query can have several facets sharing one id; key by id keeping
  // the facet with the most nodes so an idle empty facet can't clobber it.
  const nodeIdsById = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const row of registry) {
      const existing = map.get(row.id);
      if (!existing || row.nodeIds.length > existing.length) {
        map.set(row.id, row.nodeIds);
      }
    }
    return map;
  }, [registry]);

  // Track which per-row sources we applied so removed overrides get cleared.
  const appliedKeysRef = useRef<Set<string>>(new Set());

  const sync = useCallback(() => {
    clearProjectionSource(PROJECTION_QUERY_ID);

    const nextKeys = new Set<string>();
    for (const [queryId, override] of Object.entries(overrides)) {
      nextKeys.add(queryId);
      applyProjectionSource({
        focusKey: queryId,
        enabled: true,
        hops: override.hops,
        mode: override.mode,
        nodeIds: nodeIdsById.get(queryId) ?? [],
      });
    }

    // Tear down sources whose override was removed since last run.
    for (const key of appliedKeysRef.current) {
      if (!nextKeys.has(key)) {
        clearProjectionSource(key);
      }
    }
    appliedKeysRef.current = nextKeys;
  }, [overrides, nodeIdsById]);

  useEffect(() => {
    sync();
  }, [sync]);

  // Input changes (above) re-sync immediately. Topology events, however, can
  // arrive one-per-row during a streaming ingest, so collapse that burst into a
  // single re-sync per frame instead of running the full pipeline per event.
  const coalescedSync = useCoalescedCallback(sync);
  useGraphEvents({
    nodeAdded: coalescedSync,
    nodeDropped: coalescedSync,
    edgeAdded: coalescedSync,
    edgeDropped: coalescedSync,
    cleared: coalescedSync,
  });
};

// Active-query focus: dims everything outside an `active === true` query's result set via a
// transient `semantic-dim:<activeId>` NamedQuery, distinct from useDerivationSync.ts's click-set painting.

/** Stable id/handle prefix for the active-query focus projection. */
export const ACTIVE_QUERY_FOCUS_ID_PREFIX = "semantic-dim:";

export const activeQueryFocusId = (activeQueryId: string): string =>
  `${ACTIVE_QUERY_FOCUS_ID_PREFIX}${activeQueryId}`;

/**
 * Builds the transient system-projection NamedQuery that dims the complement of
 * `activeQuery`'s result set. `role: "system-projection"` + `transient: true`
 * keep it out of the user-facing list and out of workspace serialization.
 */
export const buildActiveQueryFocusQuery = (activeQuery: NamedQuery): NamedQuery => {
  const id = activeQueryFocusId(activeQuery.id);
  const complementOfActive: Source = {
    kind: "not",
    source: { kind: "byQueryResult", queryId: resultIdForNamedQuery(activeQuery) },
  };
  return {
    id,
    handle: id,
    origin: "system",
    role: "system-projection",
    transient: true,
    action: "dim",
    target: "nodes",
    producer: {
      kind: "pipeline",
      source: complementOfActive,
      effectors: [],
    },
  };
};

/** Reconciles the active-query focus projection: no active query tears down every `semantic-dim:` entry, an active query upserts its own and removes stale ones. Pure store side effect, unit-testable directly. */
export const syncActiveQueryFocus = (
  activeQueryId: string | null,
  queries: readonly NamedQuery[]
) => {
  const namedStore = useNamedQueryStore.getState();
  const activeQuery = activeQueryId
    ? queries.find((q) => q.id === activeQueryId)
    : undefined;

  if (!activeQuery) {
    for (const q of namedStore.queries) {
      if (q.id.startsWith(ACTIVE_QUERY_FOCUS_ID_PREFIX)) {
        namedStore.removeByHandle(q.handle);
      }
    }
    return;
  }

  const focusQuery = buildActiveQueryFocusQuery(activeQuery);
  namedStore.upsert(focusQuery);

  // Tear down every other stale semantic-dim: entry so at most one ever exists.
  for (const q of useNamedQueryStore.getState().queries) {
    if (q.id.startsWith(ACTIVE_QUERY_FOCUS_ID_PREFIX) && q.id !== focusQuery.id) {
      namedStore.removeByHandle(q.handle);
    }
  }
};
