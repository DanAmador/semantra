import { create } from "zustand";

import { stringSetsEqual as setsEqual } from "@/shared/lib/stringSets";

/** A desired label: just the text. Provenance is the query set; the reconciler no longer tracks per-node `causes`. */
export interface LabelDiffEntry {
  text: string;
  /** A line of an Ask answer's list, its number in the text: drawn at full strength at any distance. */
  numbered?: boolean;
}

export interface LabelEntry {
  nodeId: string;
  label: string;
  numbered?: boolean;
}

interface LabelStoreState {
  labels: Map<string, LabelEntry>;
  showLabels: boolean;
  showEdgeLabelsOnHover: boolean;
  clearGeneration: number;
  derivationLabelNodeIds: Set<string>;
  applyDiff: (
    upserts: Map<string, LabelDiffEntry>,
    removals: Set<string>
  ) => void;
  setShowLabels: (show: boolean) => void;
  setShowEdgeLabelsOnHover: (show: boolean) => void;
  setDerivationLabelNodeIds: (ids: Set<string>) => void;
  clear: () => void;
}


const sameEntry = (existing: LabelEntry | undefined, desired: LabelDiffEntry) =>
  existing !== undefined && existing.label === desired.text && existing.numbered === desired.numbered;

export const useLabelStore = create<LabelStoreState>((set, get) => ({
  labels: new Map(),
  showLabels: true,
  showEdgeLabelsOnHover: true,
  clearGeneration: 0,
  derivationLabelNodeIds: new Set(),
  applyDiff: (upserts, removals) =>
    set((state) => {
      const next = new Map(state.labels);
      let changed = false;

      removals.forEach((nodeId) => {
        if (next.delete(nodeId)) {
          changed = true;
        }
      });

      upserts.forEach((desired, nodeId) => {
        const existing = next.get(nodeId);
        if (sameEntry(existing, desired)) return;
        next.set(nodeId, { nodeId, label: desired.text, ...(desired.numbered ? { numbered: true } : {}) });
        changed = true;
      });

      return changed ? { labels: next } : state;
    }),
  setShowLabels: (show) => set({ showLabels: show }),
  setShowEdgeLabelsOnHover: (show) => set({ showEdgeLabelsOnHover: show }),
  setDerivationLabelNodeIds: (ids) => {
    const next = new Set(ids);
    if (setsEqual(get().derivationLabelNodeIds, next)) return;
    set({ derivationLabelNodeIds: next });
  },
  clear: () =>
    set((state) => ({
      labels: new Map(),
      derivationLabelNodeIds: new Set(),
      clearGeneration: state.clearGeneration + 1,
    })),
}));
