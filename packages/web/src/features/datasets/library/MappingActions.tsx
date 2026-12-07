import { Pencil, Trash2 } from "lucide-react";
import { useId, useRef, useState, type FormEvent } from "react";

import { LIBRARY_COPY } from "./libraryCopy";
import type { EntryDataset, LibraryEntry } from "./libraryEntries";
import { useLibraryFocusStore } from "./libraryFocus";

import {
  deleteReadyMapping,
  mappingNameTaken,
  renameReadyMapping,
  useSavedMappingsStore,
} from "@/entities/query/lib/importedConnector/savedMappings";
import { fillMessage, fillPlural } from "@/features/datasets/drawer/datasetsCopy";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/ui/primitives/alert-dialog";
import { Button } from "@/shared/ui/primitives/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/primitives/dialog";

type MappingEntry = Extract<LibraryEntry, { type: "mapping" }>;

const names = new Intl.ListFormat("en", { type: "conjunction" });

/** A new name for one of Your mappings. Nothing is read again; a Dataset read with it shows the new name. */
const RenameDialog = ({ entry, open, onClose }: { entry: MappingEntry; open: boolean; onClose: () => void }) => {
  const [name, setName] = useState(entry.name);
  const [wasOpen, setWasOpen] = useState(open);
  // Each opening starts from the name it has now.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setName(entry.name);
  }
  // Another of Your mappings has the name: refused here, in words, as the module refuses it.
  const saved = useSavedMappingsStore((state) => state.saved);
  const taken = mappingNameTaken(name, entry.ready.id, saved);
  const takenId = useId();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() === "" || taken) return;
    void renameReadyMapping(entry.ready.id, name);
    onClose();
  };
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent className="max-w-sm bg-card">
        <DialogHeader>
          <DialogTitle className="font-serif text-xl font-normal">{LIBRARY_COPY.renameTitle}</DialogTitle>
          <DialogDescription>{LIBRARY_COPY.renameSays}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5 text-sm font-medium text-foreground">
            {LIBRARY_COPY.renameName}
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              aria-invalid={taken || undefined}
              aria-describedby={taken ? takenId : undefined}
              className="h-9 rounded-md border border-input bg-background px-2.5 text-base font-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[invalid=true]:border-destructive"
            />
          </label>
          {taken ? (
            <p id={takenId} data-rename-taken="" className="-mt-2 text-caption text-destructive">
              {LIBRARY_COPY.renameTaken}
            </p>
          ) : null}
          <DialogFooter className="gap-2 sm:space-x-0">
            <Button type="button" variant="outline" onClick={onClose}>
              {LIBRARY_COPY.renameCancel}
            </Button>
            <Button type="submit" disabled={name.trim() === "" || taken}>
              {LIBRARY_COPY.renameAction}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

/**
 * Asks before deleting one of Your mappings, and names the Datasets in the Scene read with it:
 * they stay as they were read. Kept, focus goes back to Delete; deleted, the pane goes with the
 * mapping and focus goes to the list (`libraryFocus.ts`).
 */
const DeleteDialog = ({
  entry,
  datasets,
  open,
  onClose,
}: {
  entry: MappingEntry;
  datasets: readonly EntryDataset[];
  open: boolean;
  onClose: () => void;
}) => {
  const deleted = useRef(false);
  const remove = () => {
    deleted.current = true;
    useLibraryFocusStore.getState().askForMine();
    void deleteReadyMapping(entry.ready.id);
  };
  // Deleted, the list has placed focus on Your mappings already: nothing is given back. The opener
  // is gone with the pane, and what is left of it (the Datasets button that controls the drawer
  // the pane was in, on a phone) would take focus from the list a tick later.
  const onCloseAutoFocus = (event: Event) => {
    if (deleted.current) event.preventDefault();
  };
  return (
    <AlertDialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <AlertDialogContent className="max-w-md" onCloseAutoFocus={onCloseAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle className="font-serif text-xl font-normal">
            {fillMessage(LIBRARY_COPY.deleteTitle, { name: entry.name })}
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="flex flex-col gap-2">
              <p>{LIBRARY_COPY.deleteSays}</p>
              <p data-delete-datasets="">
                {datasets.length > 0
                  ? fillPlural(LIBRARY_COPY.deleteUsed, datasets.length, {
                      names: names.format(datasets.map((dataset) => dataset.name)),
                    })
                  : LIBRARY_COPY.deleteUnused}
              </p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2 sm:space-x-0">
          <AlertDialogCancel>{LIBRARY_COPY.deleteKeep}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={remove}>
            {LIBRARY_COPY.deleteAction}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

/**
 * Rename and Delete, on one of Your mappings in its pane (#196). A mapping is corrected through a
 * Dataset read with it, never here; here it is named, or deleted after asking.
 */
export const MappingActions = ({ entry, datasets }: { entry: MappingEntry; datasets: readonly EntryDataset[] }) => {
  const [dialog, setDialog] = useState<"rename" | "delete" | null>(null);
  const close = () => setDialog(null);
  return (
    <div data-mapping-actions="" className="mt-2 flex flex-wrap gap-2">
      <Button type="button" size="sm" variant="outline" onClick={() => setDialog("rename")} className="text-foreground max-sm:h-10">
        <Pencil aria-hidden="true" /> {LIBRARY_COPY.rename}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        onClick={() => setDialog("delete")}
        className="text-destructive hover:bg-destructive/10 hover:text-destructive max-sm:h-10"
      >
        <Trash2 aria-hidden="true" /> {LIBRARY_COPY.delete}
      </Button>
      <RenameDialog entry={entry} open={dialog === "rename"} onClose={close} />
      <DeleteDialog entry={entry} datasets={datasets} open={dialog === "delete"} onClose={close} />
    </div>
  );
};
