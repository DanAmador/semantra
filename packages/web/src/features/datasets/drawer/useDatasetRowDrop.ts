import { useEffect, useRef, useState, type DragEvent } from "react";
import { toast } from "sonner";

import type { DatasetRowModel } from "./datasetRows";
import { DATASETS_COPY, fillMessage, fillPlural } from "./datasetsCopy";
import { useDatasetsDrawerStore } from "./datasetsDrawerStore";
import { carriesFiles, claimFileDrop } from "./fileDrag";
import { stackFiles } from "./stackFiles";

import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { errorMessage } from "@/shared/lib/errors";

/** What a row says about the last drop on it. */
export type RowDropNote =
  | { kind: "pending"; text: string }
  | { kind: "error"; text: string }
  /** Guidance that fades on its own. */
  | { kind: "info"; text: string };

/** How long a Live row keeps saying where files go, in ms. */
const INFO_MS = 4000;

/**
 * Files dropped onto a Dataset's row (#88), or onto its pane (#195). An imported row lights up
 * while files are dragged over it, and a drop stacks them onto its Dataset, read again in place
 * (`stackFiles`); a failed read shows its message there. A Live row takes the drop too, but only
 * says where files go.
 * Either way the drop is claimed here (`claimFileDrop`), so the Scene's window-level drop target
 * leaves it alone: one drop does exactly one thing.
 */
export const useDatasetRowDrop = (row: DatasetRowModel) => {
  const [over, setOver] = useState(false);
  const [note, setNote] = useState<RowDropNote | null>(null);
  const connectorId = useSceneDataSourceStore((state) => state.attachedSources.get(row.sourceId)?.connectorId);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (note?.kind !== "info") return;
    const timer = window.setTimeout(() => setNote(null), INFO_MS);
    return () => window.clearTimeout(timer);
  }, [note]);

  const { datasetId, sourceId, name } = row;

  // Claimed, so the drop lands on this row; only a row that can stack lights up.
  const onDragOver = (event: DragEvent<HTMLElement>) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (datasetId) setOver(true);
  };

  const onDragLeave = (event: DragEvent<HTMLElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setOver(false);
  };

  const stack = (id: string, files: File[]) => {
    const first = files[0]!.name;
    setNote({ kind: "pending", text: fillPlural(DATASETS_COPY.stacking, files.length, { file: first }) });
    void stackFiles(id, files, connectorId)
      .catch((error: unknown) => ({
        ok: false as const,
        message: errorMessage(error, fillMessage(DATASETS_COPY.stackFailed, { name })),
      }))
      .then((result) => {
        if (result.ok) {
          toast.success(fillPlural(DATASETS_COPY.stacked, files.length, { file: first, name }));
          if (!mounted.current) return;
          setNote(null);
          // The row is marked, and its file count and names say the rest. Its pane, when it is the
          // one open, shows the new files last; no pane opens by itself.
          useDatasetsDrawerStore.getState().revealDatasets([sourceId]);
          return;
        }
        // The drawer was closed meanwhile: the message still reaches the user.
        if (!mounted.current) toast.error(result.message);
        else setNote({ kind: "error", text: result.message });
      });
  };

  const onDrop = (event: DragEvent<HTMLElement>) => {
    if (!carriesFiles(event)) return;
    claimFileDrop(event);
    setOver(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length === 0) return;
    if (datasetId) stack(datasetId, files);
    else setNote({ kind: "info", text: DATASETS_COPY.liveDrop });
  };

  return {
    /** Files are being dragged over a row that can stack them. */
    over,
    note,
    dismissNote: () => setNote(null),
    dropHandlers: { onDragEnter: onDragOver, onDragOver, onDragLeave, onDrop },
  };
};
