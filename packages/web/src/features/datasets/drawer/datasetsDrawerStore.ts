import { create, type StoreApi, type UseBoundStore } from "zustand";

/** The pane's element id (#195), for its row's `aria-controls` and for the file drop overlay, which stops short of it. */
export const DATASETS_PANE_ID = "datasets-drawer-pane";

/** The top bar's Datasets button (`WorkspaceStrip`): a Dataset's table puts focus here when it closes the sheet to show a row in the Scene. */
export const DATASETS_BUTTON_ID = "datasets-drawer-button";

/** The drawer's two faces (#195): the Datasets in the Scene, and the Connector library. */
export type DrawerFace = "scene" | "library";

/**
 * What a pane is open on, as one key: the row that opens it carries it (`data-pane-opener`), so
 * focus finds its way back to that row when the pane closes.
 */
export const datasetPaneKey = (sourceId: string): string => `dataset:${sourceId}`;
export const entryPaneKey = (entryId: string): string => `entry:${entryId}`;

/**
 * What the Datasets drawer shows (#88, #195): whether it is open, which face, and what its pane is
 * open on. Each face keeps its own pane: a Dataset's on In the Scene, a library entry's on
 * Library. A pane opens when a person picks a row or an entry, and at no other time: an import
 * marks its Datasets' rows and leaves the pane as it is ({@link DatasetsDrawerState.revealDatasets}).
 * Presentation only; it changes nothing in the Scene.
 */
export interface DatasetsDrawerState {
  open: boolean;
  face: DrawerFace;
  /** The Dataset whose pane is open on the In the Scene face, by source id. */
  openedSourceId: string | null;
  /**
   * The entry a person picked on the Library face, by its library id (`libraryEntries.ts`). With
   * none picked no pane is open: the Connector library Panel shows a pane in its list's place, so
   * an entry nobody picked never opens there.
   */
  openedEntryId: string | null;
  /** The person closed the Library's pane: it stays shut, first entry included, until the face is shown again or an entry is picked. */
  libraryPaneDismissed: boolean;
  /** The Datasets an import just landed on, by source id: their rows are marked until a row is picked or the drawer closes. */
  markedSourceIds: readonly string[];
  /**
   * Counts the panes a person opened by picking a row, or a Dataset's link in the other face. The
   * pane takes the keyboard each time it changes, in whichever Panel shows it; one shown without a
   * pick does not.
   */
  picks: number;
  /**
   * Counts the writes that show a face (`setFace`, `showLibrary`). A face's Panel can be closed
   * while the store stays open on that face, so asking for it again changes no other field: this
   * count is what tells the bridge to show the Panel anyway.
   */
  faceAsks: number;
  setOpen: (open: boolean) => void;
  /** Show a face: its Panel opens, or comes to the front (the store is open from here on). */
  setFace: (face: DrawerFace) => void;
  /** Open the faces on one Dataset a person picked elsewhere (the strip's chip, a link): the In the Scene face, with its pane. A pick. */
  openDataset: (sourceId: string) => void;
  /**
   * Show where an import landed: the drawer opens on the In the Scene face with those Datasets'
   * rows marked. No pane opens by itself: one a person has open there stays as it is, and
   * otherwise there is none.
   */
  revealDatasets: (sourceIds: readonly string[]) => void;
  /** Pick a Dataset's row: its pane opens, or closes when it is the open one (one pane at a time). */
  toggleDataset: (sourceId: string) => void;
  /** Pick a library entry's row: the Library face, with its pane. */
  openEntry: (entryId: string) => void;
  /**
   * Show the Library face, with the pane it had: the Connector library Panel opens, or comes to the
   * front, even when the Datasets Panel was opened straight through the seam (the top bar's button)
   * and the store was closed.
   */
  showLibrary: () => void;
  /** Close the pane of a face (the one that is showing, by default: a Panel names its own, since both can be open). */
  closePane: (face?: DrawerFace) => void;
  /** What a face's pane was open on is gone (a Dataset removed, a mapping deleted): the pane is forgotten, so it cannot come back by itself. */
  forgetPane: (face: DrawerFace) => void;
}

/** No row is marked. One value, so a selector reading it stays stable. */
const NONE_MARKED: readonly string[] = [];

export const useDatasetsDrawerStore: UseBoundStore<StoreApi<DatasetsDrawerState>> = create<DatasetsDrawerState>(
  (set) => ({
    open: false,
    face: "scene",
    openedSourceId: null,
    openedEntryId: null,
    libraryPaneDismissed: false,
    markedSourceIds: NONE_MARKED,
    picks: 0,
    faceAsks: 0,
    setOpen: (open) => set(open ? { open } : { open, markedSourceIds: NONE_MARKED }),
    setFace: (face) => set((state) => ({ open: true, face, faceAsks: state.faceAsks + 1 })),
    openDataset: (sourceId) =>
      set((state) => ({ open: true, face: "scene", openedSourceId: sourceId, markedSourceIds: NONE_MARKED, picks: state.picks + 1 })),
    revealDatasets: (sourceIds) =>
      set((state) => ({
        open: true,
        face: "scene",
        markedSourceIds: sourceIds,
        // Only a pane that is showing now stays: one kept from before the drawer closed, or from
        // behind the other face, would come back unasked.
        openedSourceId: state.open && state.face === "scene" ? state.openedSourceId : null,
      })),
    toggleDataset: (sourceId) =>
      set((state) =>
        state.face === "scene" && state.openedSourceId === sourceId
          ? { open: true, openedSourceId: null, markedSourceIds: NONE_MARKED }
          : { open: true, face: "scene", openedSourceId: sourceId, markedSourceIds: NONE_MARKED, picks: state.picks + 1 },
      ),
    openEntry: (entryId) =>
      set((state) => ({
        open: true,
        face: "library",
        openedEntryId: entryId,
        libraryPaneDismissed: false,
        picks: state.picks + 1,
      })),
    showLibrary: () =>
      set((state) => ({ open: true, face: "library", libraryPaneDismissed: false, faceAsks: state.faceAsks + 1 })),
    closePane: (face) =>
      set((state) =>
        (face ?? state.face) === "scene" ? { openedSourceId: null } : { openedEntryId: null, libraryPaneDismissed: true },
      ),
    forgetPane: (face) => set(face === "scene" ? { openedSourceId: null } : { openedEntryId: null }),
  }),
);
