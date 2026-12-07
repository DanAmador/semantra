import { useState, type FormEvent } from "react";

import type { ImportedDataset } from "@/entities/query/lib/importedConnector/datasetGraph";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { saveReadyMapping } from "@/entities/query/lib/importedConnector/savedMappings";
import { fillMessage } from "@/features/datasets/drawer/datasetsCopy";
import { cn } from "@/shared/lib/utils";

const SAVE_WORDS = {
  save: "Save as your mapping",
  saveName: "Name your mapping",
  saveAction: "Save",
  cancel: "Cancel",
  saved: "Saved as “{name}”. The next drop of this shape is read with it.",
  saveFailed: "Could not save it: {reason}",
} as const;

const BUTTON =
  "h-7 rounded-md border px-2.5 text-caption focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";
const QUIET = "border-border text-foreground hover:bg-muted";
const PRIMARY = "border-transparent bg-primary text-primary-foreground hover:bg-primary/90";

/**
 * Save the Mapping the Dataset is read with, by name, as one of Your mappings (#145): the next drop
 * of files shaped like these is read with it. The Dataset then says it was read with it. It is
 * saved with every place the ready mapping it was read with names, not only the ones these files
 * had (#189): a drop fits them when it is read. The Mapping panel offers it under the sentences,
 * and the notice on a Dataset whose shape nothing fit offers it first (#195, `primary`).
 */
export const SaveMapping = ({
  dataset,
  onDone,
  primary = false,
}: {
  dataset: ImportedDataset;
  /** What to say once it is saved, or why it could not be. */
  onDone: (message: string, saved: boolean) => void;
  /** The one thing to do here: drawn as the primary action. */
  primary?: boolean;
}) => {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState(dataset.name);
  const [saving, setSaving] = useState(false);
  if (!naming) {
    return (
      <button type="button" onClick={() => setNaming(true)} className={cn(BUTTON, primary ? PRIMARY : QUIET)}>
        {SAVE_WORDS.save}
      </button>
    );
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() === "" || saving) return;
    setSaving(true);
    try {
      const ready = await saveReadyMapping({
        name,
        mapping: dataset.fileMapping,
        files: dataset.files,
        blueprint: dataset.blueprint,
        readWith: dataset.readWith?.id,
      });
      const current = getImportedDataset(dataset.id);
      if (current) {
        useImportedDatasetStore.getState().add({
          ...current,
          readWith: { id: ready.id, name: ready.name },
          kindLabel: `${ready.name} import`,
        });
      }
      setNaming(false);
      onDone(fillMessage(SAVE_WORDS.saved, { name: ready.name }), true);
    } catch (error) {
      onDone(fillMessage(SAVE_WORDS.saveFailed, { reason: error instanceof Error ? error.message : String(error) }), false);
    } finally {
      setSaving(false);
    }
  };
  return (
    <form onSubmit={(event) => void submit(event)} className="flex w-full items-center gap-1.5">
      <input
        aria-label={SAVE_WORDS.saveName}
        value={name}
        // The form opens to type the name.
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
        onChange={(event) => setName(event.target.value)}
        className="h-7 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-caption focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <button type="submit" disabled={saving || name.trim() === ""} className={cn(BUTTON, primary ? PRIMARY : QUIET)}>
        {SAVE_WORDS.saveAction}
      </button>
      <button type="button" onClick={() => setNaming(false)} className={cn(BUTTON, QUIET)}>
        {SAVE_WORDS.cancel}
      </button>
    </form>
  );
};
