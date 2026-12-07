import { useState, type DragEvent, type ReactNode } from "react";

import { useDatasetsDrawerStore, type DrawerFace } from "./datasetsDrawerStore";
import { carriesFiles, claimFileDrop } from "./fileDrag";

import { readDrop } from "@/features/datasets/model/droppedItems";
import type { ImportedGraph } from "@/features/datasets/model/importGraph";
import { useGraphImport } from "@/features/datasets/model/useGraphImport";
import { announceImported } from "@/features/datasets/ui/announceImported";
import { ImportGraphActions, ImportStatus } from "@/features/datasets/ui/ImportGraphActions";
import { useIsPhone } from "@/shared/hooks/useIsPhone";
import { cn } from "@/shared/lib/utils";

/**
 * New Datasets are announced, and the drawer shows where they landed: the In the Scene face, with
 * their rows marked. A pane is a person's to open (the row's name), so the Scene is not covered by
 * an import.
 */
export const onImported = (imported: readonly ImportedGraph[]): void => {
  announceImported(imported);
  if (imported.length > 0) useDatasetsDrawerStore.getState().revealDatasets(imported.map((graph) => graph.sourceId));
};

/**
 * Add data, at the foot of the Datasets drawer (#88): a drop zone, on both faces. The import's
 * progress and errors are the import job's row in the Scene's jobs popup, told once and nowhere else
 * (086, as 081 did for a drop on the Scene), except on a phone, whose sheet covers the popup. Files dropped here import as a new Dataset, through the same import as a
 * drop on the Scene: the Connector or mapping that fits reads them. A folder dropped here imports as a
 * vault. The drop is claimed here
 * (`claimFileDrop`), so the Scene's window-level drop target leaves it alone and one drop imports
 * once.
 *
 * On the In the Scene face it also offers the file picker, with the foot's links beside it
 * (`links`). On the Library face each entry offers its own picker, and the Connector that reads the
 * sample offers the sample (#195), so the zone stands alone there, but on a phone, which has no drag.
 */
export const AddDataZone = ({ face = "scene", links }: { face?: DrawerFace; links?: ReactNode }) => {
  const importer = useGraphImport();
  const phone = useIsPhone();
  const [over, setOver] = useState(false);
  const { importDropped } = importer;

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setOver(true);
  };

  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setOver(false);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!carriesFiles(event)) return;
    claimFileDrop(event);
    setOver(false);
    // A folder dropped here is a vault, and one drop of folders and files is one import.
    readDrop(event.dataTransfer, (dropped) => {
      if (dropped.files.length > 0 || dropped.folders.length > 0) void importDropped(dropped).then(onImported);
    });
  };

  return (
    <>
      {/* No words: the Import button is the way in, and a file dragged anywhere lights the zone (the Scene's drop outline says the rest). */}
      <div
        data-add-data-zone=""
        data-drop-hot={over ? "true" : undefined}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className={cn(
          "rounded-[10px] border-[1.5px] border-dashed border-transparent transition-colors",
          over && "border-ring bg-ring/[0.06]",
        )}
      >
        {/* A phone has no drag, so on the Library face too the foot offers the picker (094). */}
        {face === "scene" || phone ? (
          <ImportGraphActions importer={importer} onImported={onImported} withoutSample trailing={links} />
        ) : null}
      </div>
      {/* A phone's sheet covers the jobs popup, so there the foot keeps its own status (086). */}
      {phone ? <ImportStatus importer={importer} /> : null}
    </>
  );
};
