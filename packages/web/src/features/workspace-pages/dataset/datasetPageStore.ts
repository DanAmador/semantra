import { create } from "zustand";

import type { DatasetPageTable } from "@/features/workspace-pages/datasetPage";

/**
 * What a Dataset's page keeps of each Dataset while the tab is open (#205), by source id: the
 * Records view last shown (its table and search, which the address holds while Records is open)
 * so the Records tab leads back to it from Files or Mapping, and the marked row, which the
 * address does not hold. Coming back to the page, by "Back to its records" or the browser's
 * Back, finds the row still marked. Presentation only; it changes nothing in the Scene.
 */
export interface DatasetPageView {
  records: { table: DatasetPageTable | null; search: string };
  /** The marked row, by id, and the table it is a row of (`kind:Part`). */
  marked: { table: string; id: string } | null;
}

const UNTOUCHED: DatasetPageView = { records: { table: null, search: "" }, marked: null };

interface DatasetPageState {
  views: Readonly<Record<string, DatasetPageView>>;
}

export const useDatasetPageStore = create<DatasetPageState>(() => ({ views: {} }));

const change = (sourceId: string, patch: Partial<DatasetPageView>) =>
  useDatasetPageStore.setState((state) => ({
    views: { ...state.views, [sourceId]: { ...(state.views[sourceId] ?? UNTOUCHED), ...patch } },
  }));

/** The Records view on show, as its address has it. */
export const rememberRecordsView = (sourceId: string, table: DatasetPageTable | null, search: string): void => {
  const known = useDatasetPageStore.getState().views[sourceId]?.records;
  if (known && known.search === search && known.table?.type === table?.type && known.table?.key === table?.key) return;
  change(sourceId, { records: { table, search } });
};

/** A row marked, or the mark taken off (`id` null). */
export const setMarkedRow = (sourceId: string, table: string, id: string | null): void =>
  change(sourceId, { marked: id === null ? null : { table, id } });

/** One Dataset's view, as a selector. */
export const datasetPageViewOf =
  (sourceId: string) =>
  (state: DatasetPageState): DatasetPageView =>
    state.views[sourceId] ?? UNTOUCHED;
