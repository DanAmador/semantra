import { create } from "zustand";

import type { ConnectorId } from "@/entities/query/lib/connectors";

export interface SourceBinding {
  sourceId: string;
  sourceName: string;
  connectorId: ConnectorId;
}

interface SourceBindingState {
  attachedSources: Map<string, SourceBinding>;
  attachSource: (sourceId: string, name: string, connectorId: SourceBinding["connectorId"]) => void;
  detachSource: (sourceId: string) => void;
  setSourceName: (sourceId: string, name: string) => void;
  clearAll: () => void;
}

export const useSourceBindingStore = create<SourceBindingState>((set, get) => ({
  attachedSources: new Map(),

  attachSource: (sourceId, name, connectorId) => {
    if (get().attachedSources.has(sourceId)) return;
    set((state) => {
      const next = new Map(state.attachedSources);
      next.set(sourceId, { sourceId, sourceName: name, connectorId });
      return { attachedSources: next };
    });
  },

  detachSource: (sourceId) => {
    if (!get().attachedSources.has(sourceId)) return;
    set((state) => {
      const next = new Map(state.attachedSources);
      next.delete(sourceId);
      return { attachedSources: next };
    });
  },

  setSourceName: (sourceId, name) => {
    const source = get().attachedSources.get(sourceId);
    if (!source) return;
    set((state) => {
      const next = new Map(state.attachedSources);
      next.set(sourceId, { ...source, sourceName: name });
      return { attachedSources: next };
    });
  },

  clearAll: () => {
    set({ attachedSources: new Map() });
  },
}));
