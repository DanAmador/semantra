import { ChevronRight } from "lucide-react";
import { useCallback, useState } from "react";
import { Link } from "react-router-dom";

import { showLibraryInScene } from "./sceneReturn";

import { DATASETS_COPY } from "@/features/datasets/drawer/datasetsCopy";
import type { Dropped } from "@/features/datasets/model/droppedItems";
import { useGraphImport } from "@/features/datasets/model/useGraphImport";
import { useWindowFileDrop } from "@/features/datasets/model/useWindowFileDrop";
import { announceImported } from "@/features/datasets/ui/announceImported";
import { ImportGraphActions, ImportStatus } from "@/features/datasets/ui/ImportGraphActions";
import { useIsPhone } from "@/shared/hooks/useIsPhone";
import { useScenePath } from "@/features/shell/workbench/sceneBehind";
import { WORKSPACE_COPY } from "@/shared/copy/workspaceCopy";
import { cn } from "@/shared/lib/utils";

const COPY = WORKSPACE_COPY.addData;

/**
 * Add data, on the Workspace overview (#204): a drop zone that reads files through the same import
 * a drop on the Scene uses (`useGraphImport`), so the Connector or mapping that fits reads them and
 * the new Dataset joins the cards; a folder dropped on it imports as a vault. The drop is taken
 * anywhere on the page (`useWindowFileDrop`), and the card lights up while a file is dragged over the window: the Scene's own drop target is
 * off while the Scene is parked behind a page. (Before this card is on the page, and on a page
 * with no drop zone, the layout's guard keeps a dropped file out of the browser:
 * `useStrayFileDropGuard`.) Progress and errors show in the card.
 *
 * Under the words, as at the foot of the Datasets drawer: the file picker, for a phone or a
 * keyboard, which have no file to drag (`ImportGraphActions`, the drawer's own), and "See what can
 * be added", which goes back to the Scene with the drawer on its Library face.
 */
export const AddDataCard = ({ className }: { className?: string }) => {
  const importer = useGraphImport();
  const scenePath = useScenePath();
  const phone = useIsPhone();
  const [dragging, setDragging] = useState(false);
  const { importDropped } = importer;
  const onDropped = useCallback(
    (dropped: Dropped) => {
      void importDropped(dropped).then(announceImported);
    },
    [importDropped],
  );
  useWindowFileDrop({ enabled: true, onDragChange: setDragging, onDropped });

  return (
    <div
      data-add-data=""
      data-drop-hot={dragging ? "true" : undefined}
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-xl border-[1.5px] border-dashed border-input px-5 py-10 text-center text-sm leading-snug text-muted-foreground transition-colors",
        dragging && "border-ring bg-ring/[0.06]",
        className,
      )}
    >
      <p className="max-w-md">
        <b className="font-semibold text-foreground">{COPY.lead}</b> {phone ? COPY.hintPhone : COPY.hint}
      </p>
      <ImportGraphActions
        importer={importer}
        onImported={announceImported}
        withoutSample
        className="items-center"
        trailing={
          <Link
            to={scenePath}
            onClick={showLibraryInScene}
            data-see-library=""
            className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-caption font-medium text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:h-10"
          >
            {DATASETS_COPY.seeLibrary} <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
          </Link>
        }
      />
      <ImportStatus importer={importer} className="w-full max-w-md text-left" />
    </div>
  );
};
