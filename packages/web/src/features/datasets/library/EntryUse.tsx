import type { ReadyMapping } from "@semantra/core";
import { Link2, Lock, Upload } from "lucide-react";
import { useRef, useState, type ChangeEvent, type DragEvent } from "react";

import { EntrySearch } from "./EntrySearch";
import { LIBRARY_COPY } from "./libraryCopy";
import { entryReadyMapping, type LibraryEntry } from "./libraryEntries";

import { connectPaneFor } from "@/features/connectors/connectPanes";
import { onImported } from "@/features/datasets/drawer/AddDataZone";
import { fillMessage, fillPlural } from "@/features/datasets/drawer/datasetsCopy";
import { carriesFiles, claimFileDrop } from "@/features/datasets/drawer/fileDrag";
import { importableExtensions } from "@/features/datasets/model/importGraph";
import { sampleGraphForReadyMapping } from "@/features/datasets/model/sampleGraphs";
import { useGraphImport } from "@/features/datasets/model/useGraphImport";
import { ImportStatus } from "@/features/datasets/ui/ImportGraphActions";
import { useIsPhone } from "@/shared/hooks/useIsPhone";
import { isEmbedded } from "@/shared/host/currentHost";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/primitives/button";
import { Input } from "@/shared/ui/primitives/input";

/**
 * An entry's own drop zone (#195): files dropped or chosen here, and the sample it offers, are read
 * with this entry's Ready mapping, whatever else fits them. It is the same import as a drop
 * anywhere (`useGraphImport`), told what to read with; files this entry cannot read are not
 * imported, and the jobs popup says why, once (086), except on a phone, whose sheet covers the popup.
 * The drop is claimed here (`claimFileDrop`), so the Scene's window-level drop target leaves it
 * alone and one drop imports once.
 */
const EntryDropZone = ({ name, ready, fromLink }: { name: string; ready: ReadyMapping; fromLink?: { url: string } }) => {
  const importer = useGraphImport();
  const phone = useIsPhone();
  const [over, setOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileCount = Math.max(1, ready.shape.length);
  // The sample is a file the app serves; a host such as Obsidian serves none.
  const sample = isEmbedded() ? undefined : sampleGraphForReadyMapping(ready.id);
  const busy = importer.pending !== null;
  const { importFiles } = importer;

  const read = (files: File[]) => {
    if (files.length > 0) void importFiles(files, { readWith: ready.id }).then(onImported);
  };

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
    read(Array.from(event.dataTransfer.files));
  };

  const onFilesPicked = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    // Reset so picking the same file again still fires `change`.
    event.target.value = "";
    read(files);
  };

  const [link, setLink] = useState(fromLink?.url ?? "");
  // A link is fetched only here, when the person presses the button (#272): never on its own.
  const onLink = async () => {
    if (!link.trim()) return;
    const imported = await importer.importLink(link, { readWith: ready.id });
    if (imported) onImported([imported]);
  };

  const onSample = async () => {
    if (!sample) return;
    // The sample is this entry's, so this entry reads it, as it reads a file dropped on its zone.
    const imported = await importer.importSample(sample, { readWith: ready.id });
    if (imported) onImported([imported]);
  };

  return (
    <>
      <div
        data-entry-drop-zone=""
        data-drop-hot={over ? "true" : undefined}
        onDragEnter={onDragOver}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className={cn(
          "rounded-[10px] border-[1.5px] border-dashed border-input px-3 py-2.5 text-center text-caption leading-snug text-muted-foreground transition-colors",
          over && "border-ring bg-ring/[0.06]",
        )}
      >
        <b className="font-semibold text-foreground">{fillPlural(phone ? LIBRARY_COPY.dropHerePhone : LIBRARY_COPY.dropHere, fileCount)}</b>{" "}
        {fillPlural(LIBRARY_COPY.dropSays, fileCount, { name })}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          className="max-sm:h-10"
        >
          <Upload aria-hidden="true" /> {fillPlural(LIBRARY_COPY.chooseFiles, fileCount)}
        </Button>
        {sample ? (
          <Button type="button" size="sm" disabled={busy} onClick={() => void onSample()} className="max-sm:h-10">
            {sample.entryButtonLabel}
          </Button>
        ) : null}
        <input
          ref={inputRef}
          type="file"
          accept={[...importableExtensions(), "application/json"].join(",")}
          multiple={fileCount > 1}
          hidden
          aria-label={fillPlural(LIBRARY_COPY.filesFor, fileCount, { name })}
          data-entry-file-input=""
          onChange={onFilesPicked}
        />
      </div>
      {fromLink ? (
        <form
          data-entry-link=""
          className="flex flex-col gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            void onLink();
          }}
        >
          <div className="flex gap-2">
            <Input
              type="url"
              value={link}
              onChange={(event) => setLink(event.target.value)}
              placeholder={LIBRARY_COPY.linkPlaceholder}
              aria-label={fillMessage(LIBRARY_COPY.linkLabel, { name })}
              className="h-8 min-w-0 flex-1 text-caption max-sm:h-10"
            />
            <Button type="submit" size="sm" variant="outline" disabled={busy || !link.trim()} className="max-sm:h-10">
              <Link2 aria-hidden="true" /> {LIBRARY_COPY.openLink}
            </Button>
          </div>
          <p className="text-caption leading-snug text-muted-foreground">{LIBRARY_COPY.linkSays}</p>
        </form>
      ) : null}
      {/* A phone's sheet covers the jobs popup, so there the entry keeps its own status (086). */}
      {phone ? <ImportStatus importer={importer} /> : null}
    </>
  );
};

/** A Pro connector without Pro: what it is stays in view above, and in the place of using it, what Pro includes. */
const ProLock = ({ name }: { name: string }) => (
  <div data-entry-locked="" className="rounded-[10px] border border-border bg-muted/60 p-3">
    <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
      <Lock aria-hidden="true" className="h-3.5 w-3.5" /> {fillMessage(LIBRARY_COPY.proTitle, { name })}
    </p>
    <p className="mt-1 text-caption leading-snug text-muted-foreground">{LIBRARY_COPY.proSays}</p>
  </div>
);

/**
 * How an entry is used, at its pane's foot (#195): drop or choose files for one that reads them,
 * start a search for one that takes a search, the Connector's own pane for one that takes a
 * connection (`connectPanes.ts`), and for a locked Pro connector, what Pro includes.
 */
export const EntryUse = ({ entry }: { entry: LibraryEntry }) => {
  if (entry.type === "connector" && entry.locked) return <ProLock name={entry.name} />;
  const ready = entryReadyMapping(entry);
  if (ready) {
    const fromLink = entry.type === "connector" ? entry.connector.fromLink : undefined;
    return <EntryDropZone name={entry.name} ready={ready} {...(fromLink ? { fromLink } : {})} />;
  }
  if (entry.type === "connector" && entry.connector.takes.kind === "search") {
    return (
      <EntrySearch
        name={entry.name}
        connectorId={entry.connector.working.connectorId}
        example={entry.connector.library?.searchExample}
      />
    );
  }
  if (entry.type === "connector" && entry.connector.takes.kind === "connect") {
    // The Connector's own pane, registered by its feature module at the Scene's boot.
    const ConnectPane = connectPaneFor(entry.connector.id);
    return ConnectPane ? (
      <ConnectPane entry={entry.connector} />
    ) : (
      <p data-entry-connect-missing="" className="text-caption leading-snug text-muted-foreground">
        {LIBRARY_COPY.connectMissing}
      </p>
    );
  }
  return <p className="text-caption leading-snug text-muted-foreground">{LIBRARY_COPY.urlSays}</p>;
};
