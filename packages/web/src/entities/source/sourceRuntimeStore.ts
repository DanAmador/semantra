import { create } from "zustand";

import type { RawGraphPayload } from "@/entities/brain/model/graphologyBrain";

export type SourceStatus = "attaching" | "loading" | "loaded" | "error";

export interface SourceRuntimeState {
  sourceId: string;
  status: SourceStatus;
  graphData?: RawGraphPayload;
  spawnedKinds: Set<string>;
  spawnedSubgraphs: Set<string>;
}

interface SourceRuntimeStoreState {
  sourceRuntimes: Map<string, SourceRuntimeState>;
  
  initializeRuntime: (sourceId: string) => void;
  clearRuntime: (sourceId: string) => void;
  setSourceData: (sourceId: string, data: RawGraphPayload) => void;
  setSourceStatus: (sourceId: string, status: SourceStatus) => void;
  despawnKind: (sourceId: string, kind: string) => void;
  spawnSubgraph: (sourceId: string, subgraphId: string) => void;
  despawnSubgraph: (sourceId: string, subgraphId: string) => void;
  clearAll: () => void;
}

export const useSourceRuntimeStore = create<SourceRuntimeStoreState>((set, get) => ({
  sourceRuntimes: new Map(),

  initializeRuntime: (sourceId) => {
    if (get().sourceRuntimes.has(sourceId)) return;
    set((state) => {
      const next = new Map(state.sourceRuntimes);
      next.set(sourceId, {
        sourceId,
        status: "loading",
        graphData: undefined,
        spawnedKinds: new Set(),
        spawnedSubgraphs: new Set(),
      });
      return { sourceRuntimes: next };
    });
  },

  clearRuntime: (sourceId) => {
    set((state) => {
      const next = new Map(state.sourceRuntimes);
      next.delete(sourceId);
      return { sourceRuntimes: next };
    });
  },

  setSourceData: (sourceId, data) => {
    set((state) => {
      const runtime = state.sourceRuntimes.get(sourceId);
      const next = new Map(state.sourceRuntimes);
      next.set(sourceId, {
        sourceId,
        status: "loaded",
        graphData: data,
        spawnedKinds: runtime?.spawnedKinds ?? new Set(),
        spawnedSubgraphs: runtime?.spawnedSubgraphs ?? new Set(),
      });
      return { sourceRuntimes: next };
    });
  },

  setSourceStatus: (sourceId, status) => {
    set((state) => {
      const runtime = state.sourceRuntimes.get(sourceId);
      if (!runtime) return state;
      const next = new Map(state.sourceRuntimes);
      next.set(sourceId, { ...runtime, status });
      return { sourceRuntimes: next };
    });
  },

  despawnKind: (sourceId, kind) => {
    set((state) => {
      const runtime = state.sourceRuntimes.get(sourceId);
      if (!runtime) return state;
      const next = new Map(state.sourceRuntimes);
      const nextKinds = new Set(runtime.spawnedKinds);
      nextKinds.delete(kind);
      next.set(sourceId, { ...runtime, spawnedKinds: nextKinds });
      return { sourceRuntimes: next };
    });
  },

  spawnSubgraph: (sourceId, subgraphId) => {
    set((state) => {
      const runtime = state.sourceRuntimes.get(sourceId);
      if (!runtime) return state;
      const next = new Map(state.sourceRuntimes);
      const nextSubgraphs = new Set(runtime.spawnedSubgraphs);
      nextSubgraphs.add(subgraphId);
      next.set(sourceId, { ...runtime, spawnedSubgraphs: nextSubgraphs });
      return { sourceRuntimes: next };
    });
  },

  despawnSubgraph: (sourceId, subgraphId) => {
    set((state) => {
      const runtime = state.sourceRuntimes.get(sourceId);
      if (!runtime) return state;
      const next = new Map(state.sourceRuntimes);
      const nextSubgraphs = new Set(runtime.spawnedSubgraphs);
      nextSubgraphs.delete(subgraphId);
      next.set(sourceId, { ...runtime, spawnedSubgraphs: nextSubgraphs });
      return { sourceRuntimes: next };
    });
  },

  clearAll: () => {
    set({ sourceRuntimes: new Map() });
  },
}));
