import { FileJson, FolderOpen } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";

import { announceImported } from "./announceImported";
import { ImportGraphActions } from "./ImportGraphActions";
import { MapOfMathCard } from "./MapOfMathCard";

import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { findFacePanes, findFaceRoots } from "@/features/datasets/drawer/datasetsPlaces";
import type { Dropped } from "@/features/datasets/model/droppedItems";
import { useGraphImport } from "@/features/datasets/model/useGraphImport";
import { useWindowFileDrop } from "@/features/datasets/model/useWindowFileDrop";
import { HOST_DROP_COPY, useHostDrop } from "@/features/host-vault/useHostDrop";
import { usePanelVisible } from "@/features/scene/dock/panelCommands";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { useEmptySceneOfferSlot } from "@/features/scene/ui/emptySceneOfferSlot";
import { startDemoTour, useTourOffered } from "@/features/tour/TourInvitation";
import { useIsPhone } from "@/shared/hooks/useIsPhone";

/** Does this box overlap the Scene's frame? */
const overlaps = (box: DOMRect, frame: DOMRect): boolean => box.right > frame.left && box.left < frame.right && box.bottom > frame.top && box.top < frame.bottom;

/**
 * Where the drop overlay stops so an open Datasets face stays uncovered during a drag, and its
 * rows and Add data zone can take the drop (#88): right of the face's Panel on a desktop, above
 * the phone's bottom sheet. Its pane stays uncovered too (#195): an entry's own drop zone is in it.
 * Measured once per drag, against the box the overlay fills.
 *
 * The face is wherever its Panel is shown (`datasetsPlaces`). A Panel docked beside the Scene is
 * not over the box the overlay fills, so it takes nothing from it; one floated over the Scene does.
 */
const useDrawerClearance = (dragging: boolean, overlay: RefObject<HTMLElement | null>): CSSProperties | undefined => {
  // Either face shown: a Datasets Panel is visible (a Panel opened from the dock's own UI never touches the drawer store).
  const shown = [usePanelVisible("datasets"), usePanelVisible("connector-library")].some(Boolean);
  const phone = useIsPhone();
  const [clearance, setClearance] = useState<CSSProperties | undefined>(undefined);
  useLayoutEffect(() => {
    const frame = overlay.current?.offsetParent ?? overlay.current?.parentElement ?? null;
    const roots = dragging && shown ? findFaceRoots() : [];
    if (roots.length === 0 || !frame) {
      setClearance(undefined);
      return;
    }
    const box = frame.getBoundingClientRect();
    const covering = [...roots, ...findFacePanes()].map((element) => element.getBoundingClientRect()).filter((rect) => overlaps(rect, box));
    if (covering.length === 0) {
      setClearance(undefined);
      return;
    }
    if (phone) {
      const top = Math.min(...covering.map((rect) => rect.top));
      setClearance({ bottom: Math.max(0, box.bottom - top) });
      return;
    }
    const right = Math.max(...covering.map((rect) => rect.right));
    setClearance({ left: Math.max(0, right - box.left) });
  }, [dragging, shown, phone, overlay]);
  return clearance;
};

/**
 * Bring-your-own-graph on the Scene: a file dropped anywhere on the Scene is
 * imported (attach + `load` query, framed) and the Datasets drawer opens with the new
 * Datasets' rows marked (#88; a pane stays a person's to open, #195), the empty Scene's card
 * offers the sample and a file picker under its search field (`emptySceneOfferSlot`). The formats it reads are named only when a file is refused (the importer's error, ticket semantra/quiet-scene/133). A drop a nested zone already claimed (the
 * drawer's Add data, a Dataset's row) is left alone (`useWindowFileDrop`), so one drop
 * does one thing. While the drawer is open, the drop overlay leaves it uncovered and the
 * import's progress and errors show in the Scene's jobs popup (`JobsPopup`): the import job is the one
 * place they are told, so this target draws no status of its own (ticket 081).
 */
export const SceneDatasetDropTarget = () => {
  const sceneVisible = useSceneSessionStore((s) => s.sceneVisible);
  // The empty Scene's card holds the offer: it hands over its slot only while it shows, so the offer
  // goes with it once anything is loaded, and while the palette's pop-up (ticket 071) is open.
  const offerSlot = useEmptySceneOfferSlot((s) => s.slot);
  const tourOffered = useTourOffered();

  const importer = useGraphImport();
  const [dragging, setDragging] = useState(false);
  const { importDropped } = importer;
  // A drop of files, folders or both is one import; a folder is announced and revealed by its own import.
  const onDropped = useCallback(
    (dropped: Dropped) => {
      void importDropped(dropped).then((imported) => {
        announceImported(imported);
        if (imported.length > 0) useDatasetsDrawerStore.getState().revealDatasets(imported.map((graph) => graph.sourceId));
      });
    },
    [importDropped],
  );
  // Notes and folders dragged from the host (Obsidian's file explorer) show only those (plugin spec §10).
  const hostDrop = useHostDrop();
  useWindowFileDrop({ enabled: sceneVisible, onDragChange: setDragging, onDropped, host: hostDrop });
  const hostOver = sceneVisible && hostDrop.over;
  const overlayShown = dragging || hostOver;

  const overlayRef = useRef<HTMLDivElement>(null);
  const clearance = useDrawerClearance(overlayShown, overlayRef);

  return (
    <>
      {overlayShown ? (
        <div
          ref={overlayRef}
          data-drop-overlay=""
          style={clearance}
          className="pointer-events-none absolute inset-0 z-[5020] p-4 sm:p-6"
        >
          <div className="flex h-full w-full flex-col items-center justify-center rounded-3xl border-2 border-dashed border-signal/70 bg-card/70 text-center backdrop-blur-sm">
            {hostOver ? (
              <>
                <FolderOpen className="h-8 w-8 text-signal" aria-hidden="true" />
                <p className="mt-3 text-base font-medium text-foreground">{HOST_DROP_COPY.over}</p>
              </>
            ) : (
              <>
                <FileJson className="h-8 w-8 text-signal" aria-hidden="true" />
                <p className="mt-3 text-base font-medium text-foreground">Drop a graph file or a folder to explore it</p>
              </>
            )}
          </div>
        </div>
      ) : null}

      {offerSlot
        ? createPortal(
            <div role="region" aria-label="Bring your own graph" className="flex flex-col gap-3 text-foreground">
              {/* The map of math first: one press, no file, the demo's way in (lean-math map). */}
              <MapOfMathCard importer={importer} onOpened={announceImported} />
              <ImportGraphActions
                importer={importer}
                onImported={announceImported}
                trailing={
                  tourOffered ? (
                    <button
                      type="button"
                      onClick={() => startDemoTour()}
                      className="ml-auto rounded-sm text-caption text-muted-foreground underline underline-offset-4 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Take the tour
                    </button>
                  ) : null
                }
              />
            </div>,
            offerSlot,
          )
        : null}
    </>
  );
};
