import { create } from "zustand";

import { normalizeHandle } from "@/entities/query/model/namedQuery";

/**
 * Ephemeral run-lifecycle store, split out from `NamedQueryStatus.state` so run-state churn
 * never reaches the persisted `workspaceDoc` (this store is never serialized). Every
 * `markRunning` is paired with a `clearRunning` via `namedQueryStore.setStatus`.
 */
interface QueryRunStoreState {
  runningHandles: Record<string, true>;
  markRunning: (handle: string) => void;
  clearRunning: (handle: string) => void;
  isRunning: (handle: string) => boolean;
}

export const useQueryRunStore = create<QueryRunStoreState>((set, get) => ({
  runningHandles: {},
  markRunning: (handle) =>
    set((state) => {
      const h = normalizeHandle(handle);
      if (state.runningHandles[h]) return state;
      return { runningHandles: { ...state.runningHandles, [h]: true } };
    }),
  clearRunning: (handle) =>
    set((state) => {
      const h = normalizeHandle(handle);
      if (!state.runningHandles[h]) return state;
      const next = { ...state.runningHandles };
      delete next[h];
      return { runningHandles: next };
    }),
  isRunning: (handle) => get().runningHandles[normalizeHandle(handle)] === true,
}));
