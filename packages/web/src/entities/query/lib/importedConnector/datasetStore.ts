import { create } from "zustand";

import type { ImportedDataset } from "./datasetGraph";

/**
 * Imported files, in memory for this browser session only (ticket #70 decides
 * persistence). The connector reads datasets from here; nothing else writes the scene
 * from it. A reload empties it, and restore (#111) skips, but never deletes, queries
 * that still point at a dataset that is gone (see `ConnectorDefinition.isSourceAvailable`);
 * a source imported from one of the app's own bundled samples re-fetches and re-registers
 * itself here instead (see `features/datasets/model/sampleGraphs.ts`).
 */
interface ImportedDatasetState {
  /** Insertion order is import order. */
  datasets: ReadonlyMap<string, ImportedDataset>;
  /** Adds, or replaces the dataset with that id: a re-read keeps its id (identity.ts). */
  add: (dataset: ImportedDataset) => void;
  remove: (datasetId: string) => void;
  clear: () => void;
}

export const useImportedDatasetStore = create<ImportedDatasetState>((set) => ({
  datasets: new Map(),
  add: (dataset) =>
    set((state) => {
      const next = new Map(state.datasets);
      next.set(dataset.id, dataset);
      return { datasets: next };
    }),
  remove: (datasetId) =>
    set((state) => {
      if (!state.datasets.has(datasetId)) return state;
      const next = new Map(state.datasets);
      next.delete(datasetId);
      return { datasets: next };
    }),
  clear: () => set({ datasets: new Map() }),
}));

export const getImportedDataset = (datasetId: string): ImportedDataset | undefined =>
  useImportedDatasetStore.getState().datasets.get(datasetId);

export const allImportedDatasets = (): ImportedDataset[] =>
  Array.from(useImportedDatasetStore.getState().datasets.values());

/**
 * The Dataset opened from the file at `path` of a folder's Dataset (065), or from a file it was read with
 * (a liaison graph's metadata), when one is here.
 */
export const openedFileOf = (folderDatasetId: string, path: string): ImportedDataset | undefined =>
  allImportedDatasets().find(
    ({ openedFrom }) =>
      openedFrom?.datasetId === folderDatasetId && (openedFrom.path === path || openedFrom.with?.includes(path) === true),
  );
