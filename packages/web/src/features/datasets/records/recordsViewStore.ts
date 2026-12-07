import { create } from "zustand";

import type { TableRef } from "./recordsModel";

/** What the pane shows of one Dataset: its tab, and on Data which table, the search and the marked row. */
export interface RecordsView {
  /** The pane's tab last picked for the Dataset; `null` until one is, and the pane opens on its first. */
  paneTab: string | null;
  /** The kind or relation picked; `null` until one is, and the Dataset's first kind shows. */
  table: TableRef | null;
  search: string;
  /** The marked row, by id: a node's id or a link's key in the Scene. */
  marked: string | null;
}

const UNTOUCHED: RecordsView = { paneTab: null, table: null, search: "", marked: null };

/**
 * The pane's view of each Dataset, by source id (#202): kept outside the pane so going to Shape and
 * back, or closing the drawer (a phone lowers it to show a row in the Scene) and opening it again,
 * finds the same tab, table, search and marked row. Presentation only; it changes nothing in the
 * Scene, and lasts for the session.
 */
interface RecordsViewState {
  views: Readonly<Record<string, RecordsView>>;
  pickPaneTab: (sourceId: string, tab: string) => void;
  /** Pick a kind or a relation; the search and the mark start empty on it. */
  pickTable: (sourceId: string, table: TableRef) => void;
  setSearch: (sourceId: string, search: string) => void;
  setMarked: (sourceId: string, marked: string | null) => void;
}

export const useRecordsViewStore = create<RecordsViewState>((set) => {
  const change = (sourceId: string, patch: Partial<RecordsView>) =>
    set((state) => ({ views: { ...state.views, [sourceId]: { ...(state.views[sourceId] ?? UNTOUCHED), ...patch } } }));
  return {
    views: {},
    pickPaneTab: (sourceId, paneTab) => change(sourceId, { paneTab }),
    pickTable: (sourceId, table) => change(sourceId, { table, search: "", marked: null }),
    setSearch: (sourceId, search) => change(sourceId, { search }),
    setMarked: (sourceId, marked) => change(sourceId, { marked }),
  };
});

/** One Dataset's view, as a selector. */
export const recordsViewOf =
  (sourceId: string) =>
  (state: RecordsViewState): RecordsView =>
    state.views[sourceId] ?? UNTOUCHED;
