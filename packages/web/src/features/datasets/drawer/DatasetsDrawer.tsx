import { ArrowUpRight, ChevronRight } from "lucide-react";
import { Fragment, useEffect, useRef, type CSSProperties, type MutableRefObject, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";

import { AddDataZone } from "./AddDataZone";
import { DatasetPane } from "./DatasetPane";
import { DatasetRow } from "./DatasetRow";
import { nestOpenedRows, useDatasetRows, type DatasetRowModel } from "./datasetRows";
import { DATASETS_COPY, fillMessage } from "./datasetsCopy";
import {
  DATASETS_PANE_ID,
  datasetPaneKey,
  entryPaneKey,
  useDatasetsDrawerStore,
  type DrawerFace,
} from "./datasetsDrawerStore";
import { PaneIdContext } from "./paneId";
import type { PanePlacement } from "./panePlacement";

import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { EntryPane } from "@/features/datasets/library/EntryPane";
import {
  entryDatasets,
  libraryEntryById,
  useLibraryGroups,
  type LibraryEntry,
} from "@/features/datasets/library/libraryEntries";
import { LibraryFace } from "@/features/datasets/library/LibraryFace";
import { ROUTES } from "@/shared/config/routes";

/**
 * The Datasets faces (#88, #195; spec R13): In the Scene, every Dataset as a row (its colour, what
 * read it, its counts and an eye on its load Query), and Library, the Connector library: everything
 * that can be added. Each is a Panel (`DatasetsPanel`, `ConnectorLibraryPanel`); the row picked on
 * either opens in a pane in the face's place, with a way back. Add data is at the foot. The floating
 * drawer that once framed both went with the floating shell.
 */

const FOOT = "flex shrink-0 flex-col gap-2 border-t border-border px-2.5 pt-2.5 pb-[max(0.625rem,var(--safe-area-inset-bottom))]";
/**
 * The foot's links, beside the file picker. In a narrow Panel the words wrap, never run over each
 * other (scene-ux R21).
 */
const FOOT_LINK =
  "inline-flex min-h-8 max-w-full items-center gap-1 rounded-md px-2 text-left text-caption font-medium text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-10";

/** What a face is given to show its pane with. The drawer computes these from its frame; a Panel gives none. */
export interface FaceProps {
  /** `push`: the pane takes the face's place, with a way back. `side`: the pane shows beside the drawer, through `paneHost`. */
  placement: PanePlacement;
  /** The pane's close button, when the pane is in the face's place: closes the whole drawer, or the Panel. */
  onClose: () => void;
  /** Where a pane beside the drawer goes: below the top chrome row, above the bottom one. */
  frame?: CSSProperties;
  /** Whether the pane has the height to pin its foot. A Panel has the room to; the drawer measures. */
  tall?: boolean;
  /** Where a pane beside the drawer is rendered (a portal), since it is not inside the drawer's frame. */
  paneHost?: HTMLElement | null;
  /**
   * The drawer's one record of the picks the faces have seen, so a face that appears because a pick
   * switched faces (a Dataset named in an entry's pane) still takes the keyboard to its pane. A
   * Panel gives none: its face lives as long as the Panel.
   */
  picksSeen?: MutableRefObject<number | null>;
  /** The id of this face's pane. The drawer keeps `DATASETS_PANE_ID`; each Panel gives its own, since two can show a pane together. */
  paneId?: string;
}

/** The Dataset a face's pane is open on, while it is still in the Scene. */
const useOpenedRow = () => {
  const rows = useDatasetRows();
  const openedSourceId = useDatasetsDrawerStore((state) => state.openedSourceId);
  return { rows, openedRow: rows.find((row) => row.sourceId === openedSourceId), openedSourceId };
};

/**
 * The entry the Library face's pane is open on: the one a person picked. With none picked and
 * room beside the drawer (`deriveFirst`, the drawer's alone: a Panel shows panes in its own place),
 * the first entry, so the pane is not empty there. That one is nobody's pick: it never takes the
 * list's place, so it goes when the pane loses its place beside the drawer, and it stays shut once
 * closed.
 */
const useOpenedEntry = (deriveFirst: boolean) => {
  const groups = useLibraryGroups();
  const openedEntryId = useDatasetsDrawerStore((state) => state.openedEntryId);
  const libraryPaneDismissed = useDatasetsDrawerStore((state) => state.libraryPaneDismissed);
  const pickedEntry = libraryEntryById(groups, openedEntryId);
  const openedEntry = pickedEntry ?? (deriveFirst && !libraryPaneDismissed ? groups[0]?.entries[0] : undefined);
  return { groups, openedEntry, openedEntryId, pickedEntry };
};

/**
 * The pane takes the keyboard when a row of this face is picked, and when what had focus went away
 * with the list it replaced. When it closes from inside (its ✕, Escape, Back), focus goes back to
 * the row that opened it; closed from its own row or by switching faces, focus stays where it is.
 * A pick on the other face (both Panels can be open) is none of this face's business.
 */
const usePaneFocus = (
  rootRef: RefObject<HTMLElement | null>,
  face: DrawerFace,
  paneId: string,
  paneKey: string | null,
  picks: number,
  picksSeen?: MutableRefObject<number | null>,
): void => {
  const before = useRef<{ key: string | null; picks: number } | null>(null);
  useEffect(() => {
    const was = before.current ?? (picksSeen?.current != null ? { key: null, picks: picksSeen.current } : null);
    before.current = { key: paneKey, picks };
    if (picksSeen) picksSeen.current = picks;
    // The face has just appeared: the drawer or the Panel took focus itself.
    if (was === null) return;
    // The face's own document: dockview moves a popped-out Panel's DOM into another window's. The
    // pane is found by id (a drawer's side pane is portalled outside the face's root), in that document.
    const doc = rootRef.current?.ownerDocument ?? document;
    const lost = doc.activeElement === null || doc.activeElement === doc.body;
    if (paneKey !== null) {
      const ownPick = picks !== was.picks && useDatasetsDrawerStore.getState().face === face;
      if (ownPick || (lost && paneKey !== was.key)) doc.getElementById(paneId)?.focus({ preventScroll: true });
      return;
    }
    if (was.key === null || !lost) return;
    const opener = [...(rootRef.current?.querySelectorAll<HTMLElement>("[data-pane-opener]") ?? [])].find(
      (element) => element.dataset.paneOpener === was.key,
    );
    (opener ?? rootRef.current)?.focus({ preventScroll: true });
  }, [paneKey, picks, rootRef, picksSeen, face, paneId]);
};

/**
 * A pane whose Dataset left the Scene, or whose entry left the library, is closed for good: the
 * same Dataset imported again, or the mapping saved again, does not open a pane by itself. The
 * faces do it for themselves while they show; this does it for a face that is not mounted (the
 * other tab of the drawer, a Panel behind another tab), so it holds whichever is. Mounted by the
 * drawer's frame and by the Panels' bridge, which are there whatever a face is doing.
 */
export const useForgetGonePanes = (): void => {
  const rows = useDatasetRows();
  const groups = useLibraryGroups();
  const openedSourceId = useDatasetsDrawerStore((state) => state.openedSourceId);
  const openedEntryId = useDatasetsDrawerStore((state) => state.openedEntryId);
  const datasetGone = openedSourceId !== null && !rows.some((row) => row.sourceId === openedSourceId);
  const entryGone = openedEntryId !== null && !libraryEntryById(groups, openedEntryId);
  useEffect(() => {
    const { forgetPane } = useDatasetsDrawerStore.getState();
    if (datasetGone) forgetPane("scene");
    if (entryGone) forgetPane("library");
  }, [datasetGone, entryGone]);
};

/** Where a pane goes: in the face's place (a push), or portalled beside the drawer. */
const placePane = (pane: ReactNode, placement: PanePlacement, paneHost: HTMLElement | null | undefined) =>
  placement.mode === "side" && pane && paneHost ? createPortal(pane, paneHost) : null;

const FACE_ROOT = "flex min-h-0 flex-1 flex-col focus:outline-none";

/**
 * The In the Scene face: every Dataset as a row, Add data at the foot, and the open Dataset's pane
 * (in the face's place on a push). It carries its own pane state: a pane whose Dataset left the
 * Scene is forgotten, focus goes to the pane on a pick and back to the row when it closes. The
 * drawer and the Datasets Panel both render it.
 */
export const DatasetsFace = ({ placement, onClose, frame, tall = true, paneHost, picksSeen, paneId = DATASETS_PANE_ID }: FaceProps) => {
  const { rows, openedRow, openedSourceId } = useOpenedRow();
  const markedSourceIds = useDatasetsDrawerStore((state) => state.markedSourceIds);
  const picks = useDatasetsDrawerStore((state) => state.picks);
  const { toggleDataset, forgetPane } = useDatasetsDrawerStore.getState();
  const rootRef = useRef<HTMLDivElement>(null);
  const side = placement.mode === "side";

  // A pane whose Dataset left the Scene is closed for good: the same Dataset imported again does
  // not open a pane by itself.
  const datasetGone = openedSourceId !== null && !openedRow;
  useEffect(() => {
    if (datasetGone) forgetPane("scene");
  }, [datasetGone, forgetPane]);

  usePaneFocus(rootRef, "scene", paneId, openedRow ? datasetPaneKey(openedRow.sourceId) : null, picks, picksSeen);

  const rowOf = (row: DatasetRowModel) => (
    <DatasetRow
      key={row.sourceId}
      row={row}
      opened={row.sourceId === openedRow?.sourceId}
      marked={markedSourceIds.includes(row.sourceId)}
      onToggleOpen={() => toggleDataset(row.sourceId)}
    />
  );

  const pane = openedRow ? (
    <DatasetPane key={datasetPaneKey(openedRow.sourceId)} row={openedRow} placement={placement} frame={frame} tall={tall} onCloseDrawer={onClose} />
  ) : null;

  return (
    <PaneIdContext.Provider value={paneId}>
      <div ref={rootRef} tabIndex={-1} data-drawer-face="scene" className={FACE_ROOT}>
        {!side && pane ? (
          pane
        ) : (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-1.5">
              {rows.length === 0 ? (
                <p className="px-2 py-3 text-sm text-muted-foreground">{DATASETS_COPY.empty}</p>
              ) : (
                <ul className="flex flex-col">
                  {nestOpenedRows(rows).map(({ row, opened }) => (
                    <Fragment key={row.sourceId}>
                      {rowOf(row)}
                      {/* The files opened from its file nodes (065), under it: a sibling item, so a drop
                          on one of their rows never reaches the folder's. */}
                      {opened.length > 0 ? (
                        <li data-opened-rows="" className="ml-3 border-l border-border pl-1.5">
                          <ul aria-label={fillMessage(DATASETS_COPY.openedUnder, { name: row.name })} className="flex flex-col">
                            {opened.map(rowOf)}
                          </ul>
                        </li>
                      ) : null}
                    </Fragment>
                  ))}
                </ul>
              )}
            </div>
            <div className={FOOT}>
              <AddDataZone
                face="scene"
                // The foot's links, beside the file picker: to the Library face, and to the
                // Workspace overview page (#204).
                links={
                  <div data-drawer-links="" className="ml-auto flex min-w-0 max-w-full flex-wrap items-center gap-x-1">
                    <button type="button" onClick={() => useDatasetsDrawerStore.getState().showLibrary()} className={FOOT_LINK}>
                      <span className="min-w-0 break-words">{DATASETS_COPY.seeLibrary}</span>
                      <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                    </button>
                    <Link to={ROUTES.workspace} data-overview-link="" className={FOOT_LINK}>
                      <span className="min-w-0 break-words">{DATASETS_COPY.workspaceOverview}</span>
                      <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                    </Link>
                  </div>
                }
              />
            </div>
          </>
        )}
        {placePane(pane, placement, paneHost)}
      </div>
    </PaneIdContext.Provider>
  );
};

/**
 * The Library face: the Connector library's groups, Add data at the foot, and the open entry's pane
 * (`deriveFirstEntry`: the drawer shows the first entry beside it when none is picked). Carries its
 * own pane state and focus, as {@link DatasetsFace} does.
 */
export const LibraryFaceBody = ({
  placement,
  onClose,
  frame,
  tall = true,
  paneHost,
  picksSeen,
  paneId = DATASETS_PANE_ID,
  deriveFirstEntry = false,
}: FaceProps & { deriveFirstEntry?: boolean }) => {
  const side = placement.mode === "side";
  const { groups, openedEntry, openedEntryId, pickedEntry } = useOpenedEntry(deriveFirstEntry && side);
  const rows = useDatasetRows();
  const sources = useSceneDataSourceStore((state) => state.attachedSources);
  const picks = useDatasetsDrawerStore((state) => state.picks);
  const { openEntry, forgetPane } = useDatasetsDrawerStore.getState();
  const rootRef = useRef<HTMLDivElement>(null);
  // Which Datasets in the Scene each entry read, with their files: the library says it on both sides.
  const datasetsOf = (entry: LibraryEntry) => entryDatasets(entry, rows, sources);

  // A pane whose entry left the library is closed for good: the mapping saved again does not open
  // a pane by itself.
  const entryGone = openedEntryId !== null && !pickedEntry;
  useEffect(() => {
    if (entryGone) forgetPane("library");
  }, [entryGone, forgetPane]);

  usePaneFocus(rootRef, "library", paneId, openedEntry ? entryPaneKey(openedEntry.id) : null, picks, picksSeen);

  // A pane in the face's place is a pick; the derived first entry never takes the list's place.
  const pane = openedEntry ? (
    <EntryPane
      key={entryPaneKey(openedEntry.id)}
      entry={openedEntry}
      datasets={datasetsOf(openedEntry)}
      placement={placement}
      frame={frame}
      tall={tall}
      onCloseDrawer={onClose}
    />
  ) : null;

  return (
    <PaneIdContext.Provider value={paneId}>
      <div ref={rootRef} tabIndex={-1} data-drawer-face="library" className={FACE_ROOT}>
        {!side && pane ? (
          pane
        ) : (
          <>
            <LibraryFace groups={groups} openedEntryId={openedEntry?.id ?? null} datasetsOf={datasetsOf} onPick={openEntry} />
            <div className={FOOT}>
              <AddDataZone face="library" />
            </div>
          </>
        )}
        {placePane(pane, placement, paneHost)}
      </div>
    </PaneIdContext.Provider>
  );
};
