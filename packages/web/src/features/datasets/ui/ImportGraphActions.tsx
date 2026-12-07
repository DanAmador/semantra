import { AlertCircle, Info, Loader2, Sparkles, Upload, X } from "lucide-react";
import { useRef, type ChangeEvent, type ReactNode } from "react";

import { acceptedExtensions, type ImportedGraph } from "@/features/datasets/model/importGraph";
import { GRAPHIFY_SAMPLE } from "@/features/datasets/model/sampleGraphs";
import type { useGraphImport } from "@/features/datasets/model/useGraphImport";
import { isEmbedded } from "@/shared/host/currentHost";
import { cn } from "@/shared/lib/utils";

interface ImportGraphActionsProps {
  /** Owned by the parent so drops and buttons share one pending/error state. */
  importer: ReturnType<typeof useGraphImport>;
  onImported?: (imported: readonly ImportedGraph[]) => void;
  /**
   * Render progress and errors right under the buttons. Off by default: a host that
   * places its own {@link ImportStatus} would otherwise show every message twice.
   */
  showStatus?: boolean;
  /**
   * Leave the sample out: the Datasets drawer offers it on the entry of the Connector that reads
   * it (#195), so its foot keeps to the file picker.
   */
  withoutSample?: boolean;
  /** Set after the buttons, in their row: the drawer's links. */
  trailing?: ReactNode;
  className?: string;
}

/** Both buttons: a quiet outline, its hover an ink wash. */
const OUTLINE_BUTTON = cn(
  "flex max-w-full items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-left text-caption font-medium text-foreground transition-colors max-sm:min-h-[40px]",
  "hover:border-foreground/25 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-wait disabled:opacity-60",
);

/** Status line text for the import in flight. */
const pendingText = (pending: string): string =>
  pending === GRAPHIFY_SAMPLE.buttonLabel ? "Loading the sample graph…" : `Importing "${pending}"…`;

/** The import in flight, the last error and the last import's note, inline (never only in the console). */
export const ImportStatus = ({
  importer,
  className,
}: {
  importer: ReturnType<typeof useGraphImport>;
  className?: string;
}) =>
  importer.pending || importer.error || importer.note ? (
    <div className={cn("flex flex-col gap-2", className)}>
      {importer.pending ? (
        <p
          role="status"
          className="flex items-center gap-1.5 rounded-lg border border-foreground/10 bg-card/80 px-2.5 py-1.5 text-caption text-foreground backdrop-blur"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          {importer.progress ?? pendingText(importer.pending)}
        </p>
      ) : null}
      {importer.error ? <ImportErrorNotice message={importer.error} onDismiss={importer.clearError} /> : null}
      {importer.note ? <ImportNote message={importer.note} onDismiss={importer.clearNote} /> : null}
    </div>
  ) : null;

/**
 * "Try a code graph" + "Import" (plus progress and errors when `showStatus`). The sample
 * is a file the app serves; a host such as Obsidian serves none, so inside one there is no sample button.
 */
export const ImportGraphActions = ({
  importer,
  onImported,
  showStatus = false,
  withoutSample = false,
  trailing,
  className,
}: ImportGraphActionsProps) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const busy = importer.pending !== null;
  const accept = [...acceptedExtensions(), "application/json"].join(",");

  const onFilesPicked = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    // Reset so picking the same file again still fires `change`.
    event.target.value = "";
    if (files.length === 0) return;
    const imported = await importer.importFiles(files);
    if (imported.length > 0) onImported?.(imported);
  };

  const onSample = async () => {
    const imported = await importer.importSample();
    if (imported) onImported?.([imported]);
  };

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <div className="flex flex-wrap items-center gap-2">
        {withoutSample || isEmbedded() ? null : (
          <button
            type="button"
            onClick={() => void onSample()}
            disabled={busy}
            // The same quiet outline as Import beside it: neither is the view's one primary action.
            // (It was `bg-signal`, a large signal fill, which design.md rules out.)
            className={OUTLINE_BUTTON}
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {GRAPHIFY_SAMPLE.buttonLabel}
          </button>
        )}
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={busy}
          aria-label="Import a graph file"
          // Focus in the signal, as every button has it (design.md): the picker is also on the
          // Workspace overview's Add data card, where Tab reaches it (#204).
          className={OUTLINE_BUTTON}
        >
          <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0">Import</span>
        </button>
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          multiple
          hidden
          aria-label="Graph file to import"
          data-graph-file-input=""
          onChange={(event) => void onFilesPicked(event)}
        />
        {trailing}
      </div>
      {showStatus ? <ImportStatus importer={importer} /> : null}
    </div>
  );
};

export const ImportErrorNotice = ({ message, onDismiss }: { message: string; onDismiss: () => void }) => (
  <div
    role="alert"
    className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-caption leading-snug text-red-100"
  >
    <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0 text-red-300" aria-hidden="true" />
    <span className="min-w-0 flex-1">{message}</span>
    <button
      type="button"
      onClick={onDismiss}
      aria-label="Dismiss"
      className="shrink-0 rounded p-0.5 text-red-200 hover:bg-red-500/20"
    >
      <X className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  </div>
);

/** What a finished import left out or could not keep: worth knowing, not a failure, so a status and not an alert. */
const ImportNote = ({ message, onDismiss }: { message: string; onDismiss: () => void }) => (
  <div
    role="status"
    data-import-note=""
    className="flex items-start gap-2 rounded-lg border border-foreground/10 bg-card/80 px-2.5 py-2 text-caption leading-snug text-foreground backdrop-blur"
  >
    <Info className="mt-px h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
    <span className="min-w-0 flex-1">{message}</span>
    <button
      type="button"
      onClick={onDismiss}
      aria-label="Dismiss"
      className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-foreground/10"
    >
      <X className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  </div>
);
