import { Eye, EyeOff, Loader2, Trash2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { toast } from "sonner";

import { fileNamesLabel, rowMetaLabel, type DatasetRowModel } from "./datasetRows";
import { DATASETS_COPY, fillMessage } from "./datasetsCopy";
import { datasetPaneKey } from "./datasetsDrawerStore";
import { usePaneId } from "./paneId";
import { UnknownShapeNotice } from "./UnknownShapeNotice";
import { useDatasetRowDrop, type RowDropNote } from "./useDatasetRowDrop";

import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { ImportErrorNotice } from "@/features/datasets/ui/ImportGraphActions";
import { hostVaultDatasetId, useHostVaultReady } from "@/features/host-vault/hostVaultSync";
import { setLineEnabled } from "@/features/scene/query-explorer/registry/queryLineCommands";
import { cn } from "@/shared/lib/utils";

/** The eye's name says what pressing it does: "Hide Engine", "Show Engine". */
const eyeLabel = (row: DatasetRowModel): string =>
  fillMessage(row.loadEnabled ? DATASETS_COPY.hide : DATASETS_COPY.show, { name: row.name });

const ICON_BUTTON =
  "inline-flex h-8 w-8 items-center justify-center rounded-[7px] text-muted-foreground transition-colors hover:bg-primary/[0.06] hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:h-10 max-sm:w-10";

/** The Remove's name says whose it is: "Remove Engine from the Scene". */
const removeLabel = (row: DatasetRowModel): string => fillMessage(DATASETS_COPY.remove, { name: row.name });

/** The eye switches the Dataset's load Query, exactly as its switch in Scene Queries does. */
const switchLoad = (row: DatasetRowModel): void => {
  const query = useNamedQueryStore.getState().queries.find((candidate) => candidate.id === row.loadQueryId);
  if (query) setLineEnabled(query, !row.loadEnabled);
};

/**
 * Whether a Dataset can be taken out of the Scene from here (093): it has a load Query or files of
 * its own to take out. A Live Dataset with neither (Wikidata, which the Scene keeps attached) has
 * nothing a Remove would change. The host's vault stays too: its sync re-reads that Dataset in
 * place on every snapshot and brings back none of the Queries a Remove takes, so the eye is its way out.
 */
export const removable = (row: DatasetRowModel): boolean =>
  (row.loadQueryId !== null || row.datasetId !== null) && row.sourceId !== hostVaultDatasetId();

/**
 * Takes the Dataset out of the Scene through the one `detach` command (the palette's "detach"
 * too): its load Query and every query that names it go, with the nodes they gave. The removal of
 * its Queries is one step of the query history, so Cmd+Z brings the Dataset back from cache; its
 * files stay in the session until it is reloaded. Asks nothing: it can be undone.
 */
export const removeFromScene = (row: DatasetRowModel): void => {
  runQueryCommand({ family: "structural", kind: "detach", sourceId: row.sourceId }).catch((error: unknown) =>
    toast.error(fillMessage(DATASETS_COPY.removeFailed, { name: row.name }), {
      description: error instanceof Error ? error.message : undefined,
    }),
  );
};

/** The last drop's word on a row, or in a Dataset's pane: stacking, why it failed, or where files go. */
export const DropNote = ({ note, onDismiss }: { note: RowDropNote; onDismiss: () => void }) => (
  <div className="px-2 pb-1.5">
    {note.kind === "error" ? (
      <ImportErrorNotice message={note.text} onDismiss={onDismiss} />
    ) : (
      <p role="status" className="flex items-center gap-1.5 px-1 text-caption leading-snug text-muted-foreground">
        {note.kind === "pending" ? <Loader2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 animate-spin" /> : null}
        {note.text}
      </p>
    )}
  </div>
);

/**
 * One Dataset in the drawer (#88): its colour, name, what read it, its counts and its files by
 * name, an eye on its load Query (none when it has no load Query) and a Remove from the Scene
 * (093, `removable`). A switched-off Dataset's row is faded. Its name
 * opens the drawer's pane on its shape (#195, `DatasetPane`). Files dropped onto an imported row
 * stack onto its Dataset (`useDatasetRowDrop`). A Dataset whose shape nothing fit says so under its
 * row (`UnknownShapeNotice`). The row an import just landed on is marked (`marked`): the drawer
 * shows where the files went, and the pane stays a person's to open.
 */
export const DatasetRow = ({
  row,
  opened,
  marked = false,
  onToggleOpen,
}: {
  row: DatasetRowModel;
  opened: boolean;
  /** An import just landed on this Dataset. */
  marked?: boolean;
  onToggleOpen: () => void;
}) => {
  useHostVaultReady();
  const paneId = usePaneId();
  const ref = useRef<HTMLLIElement>(null);
  const hidden = !row.loadEnabled;
  const drop = useDatasetRowDrop(row);

  // A row opened from the card, or one an import just landed on, may be further down the list.
  useEffect(() => {
    if (opened || marked) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [opened, marked]);

  return (
    <li
      ref={ref}
      data-dataset-row=""
      data-hidden={hidden ? "true" : undefined}
      data-marked={marked ? "true" : undefined}
      data-drop-hot={drop.over ? "true" : undefined}
      {...drop.dropHandlers}
      className={cn(
        "my-0.5 rounded-[10px] transition-colors",
        opened && "bg-card shadow-[inset_0_0_0_1px_hsl(var(--border))]",
        // Where an import just landed: the signal colour, lighter than a drop in progress.
        marked && "bg-ring/[0.04] shadow-[inset_0_0_0_1px_hsl(var(--ring)/0.6)]",
        // Files dragged over a row that can stack them: the signal colour, as the Add data zone.
        drop.over && "bg-ring/[0.06] shadow-[inset_0_0_0_1.5px_hsl(var(--ring))]",
      )}
    >
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 rounded-[10px] py-1.5 pl-2 pr-1 hover:bg-primary/[0.035]">
        <span
          aria-hidden="true"
          className={cn("h-8 w-1 rounded-full", hidden && "opacity-40")}
          style={{ backgroundColor: row.tone }}
        />
        <button
          type="button"
          data-pane-opener={datasetPaneKey(row.sourceId)}
          aria-expanded={opened}
          aria-controls={opened ? paneId : undefined}
          aria-current={marked ? "true" : undefined}
          onClick={onToggleOpen}
          className={cn(
            "min-w-0 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            hidden && "opacity-60",
          )}
        >
          <span className="block truncate text-base font-medium text-foreground">{row.name}</span>{" "}
          <span className="block truncate font-mono text-xs text-muted-foreground">{rowMetaLabel(row)}</span>
          {/* Which files it was read from, by name (#195): with the line above, files and reader together. */}
          {row.fileNames && row.fileNames.length > 0 ? (
            <>
              {" "}
              <span data-row-files="" className="block truncate font-mono text-xs text-muted-foreground">
                {fileNamesLabel(row.fileNames)}
              </span>
            </>
          ) : null}
        </button>
        <div className="flex items-center">
          {row.loadQueryId ? (
            <button
              type="button"
              aria-pressed={row.loadEnabled}
              aria-label={eyeLabel(row)}
              title={eyeLabel(row)}
              onClick={() => switchLoad(row)}
              className={ICON_BUTTON}
            >
              {row.loadEnabled ? <Eye aria-hidden="true" className="h-4 w-4" /> : <EyeOff aria-hidden="true" className="h-4 w-4" />}
            </button>
          ) : (
            <span aria-hidden="true" className="w-8 max-sm:w-10" />
          )}
          {removable(row) ? (
            <button
              type="button"
              aria-label={removeLabel(row)}
              title={removeLabel(row)}
              onClick={() => removeFromScene(row)}
              className={ICON_BUTTON}
            >
              <Trash2 aria-hidden="true" className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      </div>
      {drop.note ? <DropNote note={drop.note} onDismiss={drop.dismissNote} /> : null}
      {row.datasetId ? <UnknownShapeNotice datasetId={row.datasetId} /> : null}
    </li>
  );
};
