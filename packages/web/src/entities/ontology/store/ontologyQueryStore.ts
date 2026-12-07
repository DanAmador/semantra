import { create } from "zustand";

import { foldedKinds, unfoldKinds } from "@/entities/query/command/groupFold";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { anyQuery } from "@/entities/query/model/queryProjection";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import {
  DEFAULT_ONTOLOGY_SORT_ID,
  type TagCategory,
  type TagSortOptionId,
} from "@/shared/lib/ontology";

// Pure query-to-state projections; reactive callers must read them through
// `useQueryProjection(...)`, never `useStore(s => sel(s.queries))` directly, or a
// fresh Set each render thrashes useSyncExternalStore.
export const selectInactiveLinkKinds = (queries: readonly NamedQuery[]): Set<string> => {
  const inactive = new Set<string>();
  for (const q of queries) {
    if (
      q.action === "hide" &&
      q.origin === "system" &&
      q.target === "edges" &&
      q.enabled !== false &&
      q.producer.kind === "pipeline" &&
      q.producer.source.kind === "byEdge"
    ) {
      inactive.add(q.producer.source.edgeType);
    }
  }
  return inactive;
};

export const selectInactiveNodeKinds = (queries: readonly NamedQuery[]): Set<string> => {
  const inactive = new Set<string>();
  for (const q of queries) {
    if (
      q.action === "hide" &&
      q.origin === "system" &&
      q.enabled !== false &&
      q.producer.kind === "pipeline" &&
      q.producer.source.kind === "byKind"
    ) {
      inactive.add(q.producer.source.nodeKind);
    }
  }
  // A big CAD model's parts, folded into their assemblies, read as hidden too (`groupFold.ts`).
  for (const kind of foldedKinds(queries)) inactive.add(kind);
  return inactive;
};

// Prune-orphans is a query, not a store boolean: presence of this marker NamedQuery IS the
// "on" state, and toggling upserts/removes it (no `action`, so it's a no-op for evaluation).
export const PRUNE_ORPHANS_QUERY_ID = "prune-orphans";

export const selectPruneOrphans = anyQuery(
  (q) => q.id === PRUNE_ORPHANS_QUERY_ID && q.enabled !== false
);

interface OntologyQueryStoreState {
  searchCategories: Record<TagCategory, boolean>;
  searchEntities: boolean;
  selectedSortId: TagSortOptionId;
  sortInverted: boolean;
  sortSeparateCategories: boolean;
  toggleCategory: (category: TagCategory) => void;
  setSearchEntities: (value: boolean) => void;
  setSelectedSortId: (sortId: TagSortOptionId) => void;
  toggleSortInverted: () => void;
  setSortSeparateCategories: (value: boolean) => void;
  setNodeKindActive: (kind: string, active: boolean) => void;
  setLinkKindActive: (kind: string, active: boolean) => void;
  setAllNodeKindsActive: (kinds: string[], active: boolean) => void;
  setAllLinkKindsActive: (kinds: string[], active: boolean) => void;
  toggleNodeKind: (kind: string) => void;
  toggleLinkKind: (kind: string) => void;
  isLinkKindActive: (kind: string) => boolean;
  /** Hides nodes with no active incident edge; "on" state is derived via {@link selectPruneOrphans}. */
  setPruneOrphans: (value: boolean) => void;
  togglePruneOrphans: () => void;
}

export const useOntologyQueryStore = create<OntologyQueryStoreState>()(
  (set, get) => ({
    searchCategories: { node: true, link: true },
    searchEntities: true,
    selectedSortId: DEFAULT_ONTOLOGY_SORT_ID,
    sortInverted: false,
    sortSeparateCategories: false,
    togglePruneOrphans: () => {
      const named = useNamedQueryStore.getState();
      const existing = named.queries.find((q) => q.id === PRUNE_ORPHANS_QUERY_ID);
      if (existing) {
        named.removeByHandle(existing.handle);
        return;
      }
      named.upsert({
        id: PRUNE_ORPHANS_QUERY_ID,
        handle: "pruneorphans",
        label: "Prune orphans",
        producer: { kind: "pipeline", source: { kind: "byId", ids: [] }, effectors: [] },
        origin: "system",
      });
    },
    setPruneOrphans: (value) => {
      const on = selectPruneOrphans(useNamedQueryStore.getState().queries);
      if (on !== value) get().togglePruneOrphans();
    },
    toggleCategory: (category) =>
      set((state) => ({
        searchCategories: {
          ...state.searchCategories,
          [category]: !state.searchCategories[category],
        },
      })),
    setSearchEntities: (value) =>
      set((state) =>
        state.searchEntities === value ? state : { searchEntities: value }
      ),
    setSelectedSortId: (sortId) =>
      set((state) => ({
        selectedSortId:
          state.selectedSortId === sortId ? state.selectedSortId : sortId,
      })),
    toggleSortInverted: () =>
      set((state) => ({
        sortInverted: !state.sortInverted,
      })),
    setSortSeparateCategories: (value) =>
      set((state) =>
        state.sortSeparateCategories === value
          ? state
          : { sortSeparateCategories: value }
      ),
    setNodeKindActive: (kind, active) => {
      get().setAllNodeKindsActive([kind], active);
    },
    setLinkKindActive: (kind, active) => {
      get().setAllLinkKindsActive([kind], active);
    },
    setAllNodeKindsActive: (kinds, active) => {
      const named = useNamedQueryStore.getState();
      // Showing a kind shows all of it, folded parts included.
      if (active) unfoldKinds(kinds);

      for (const kind of kinds) {
        const id = `kind-hide:${kind}`;
        if (active) {
          const query = named.queries.find((q) => q.id === id);
          if (query) {
            named.removeByHandle(query.handle);
          }
        } else {
          named.upsert({
            id,
            handle: `kindhide${kind.toLowerCase().replace(/[^a-z0-9]/g, "")}`,
            label: `Hide ${kind}`,
            producer: {
              kind: "pipeline" as const,
              source: { kind: "byKind", nodeKind: kind },
              effectors: [],
            },
            action: "hide",
            enabled: true,
            origin: "system",
          });
        }
      }
    },
    setAllLinkKindsActive: (kinds, active) => {
      const named = useNamedQueryStore.getState();

      for (const kind of kinds) {
        const id = `edge-hide:${kind}`;
        if (active) {
          const query = named.queries.find((q) => q.id === id);
          if (query) {
            named.removeByHandle(query.handle);
          }
        } else {
          named.upsert({
            id,
            handle: `edgehide${kind.toLowerCase().replace(/[^a-z0-9]/g, "")}`,
            label: `Hide ${kind}`,
            producer: {
              kind: "pipeline" as const,
              source: { kind: "byEdge", edgeType: kind },
              effectors: [],
            },
            action: "hide",
            target: "edges",
            enabled: true,
            origin: "system",
          });
        }
      }
    },
    toggleNodeKind: (kind) => {
      const inactive = selectInactiveNodeKinds(useNamedQueryStore.getState().queries);
      get().setNodeKindActive(kind, inactive.has(kind));
    },
    toggleLinkKind: (kind) => {
      const queries = useNamedQueryStore.getState().queries;
      const inactive = selectInactiveLinkKinds(queries);
      get().setLinkKindActive(kind, inactive.has(kind));
    },
    isLinkKindActive: (kind) => {
      const queries = useNamedQueryStore.getState().queries;
      return !selectInactiveLinkKinds(queries).has(kind);
    },
  })
);
