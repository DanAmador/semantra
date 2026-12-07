import { File as FileIcon } from "lucide-react";
import { useId, useMemo, useState, type ReactNode } from "react";

import { removable, removeFromScene } from "./DatasetRow";
import type { DatasetRowModel } from "./datasetRows";
import { DATASETS_COPY, fillMessage } from "./datasetsCopy";
import { useDatasetsDrawerStore } from "./datasetsDrawerStore";

import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { readWithNow, useSavedMappingsStore } from "@/entities/query/lib/importedConnector/savedMappings";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { datasetCapabilities } from "@/features/datasets/library/capabilities";
import { CAPABILITY_WORDS } from "@/features/datasets/library/libraryCopy";
import { libraryEntryReading, useLibraryGroups } from "@/features/datasets/library/libraryEntries";
import { MappingPanel } from "@/features/datasets/mapping/MappingPanel";
import { fileContributions } from "@/features/datasets/model/fileContributions";
import { rereadImportedDataset, showClassesAsGraph } from "@/features/datasets/model/rereadDataset";
import { useHostVaultReady } from "@/features/host-vault/hostVaultSync";
import { cn } from "@/shared/lib/utils";

const SUBHEAD = "mb-1.5 font-mono text-2xs uppercase tracking-[0.08em] text-muted-foreground";

const LINK =
  "rounded px-1 text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:py-2";

/** What read the files, in a line right over them. */
const READER = "mb-1.5 flex flex-wrap items-center gap-x-2 text-caption text-muted-foreground";

/** Each sheet in the stack steps in this far from the one before, in px, up to a few steps. */
const STEP = 4;
const MAX_STEPS = 4;

/**
 * An imported Dataset's files, stacked like sheets in the order they were added (proposal A),
 * each with what it gave the Dataset (`fileContributions`), under what read them (`reader`): the
 * files and their reader are read together (#195). Nothing when its files are no longer loaded in
 * this session.
 */
const StackedFiles = ({ datasetId, reader }: { datasetId: string; reader: ReactNode }) => {
  const dataset = useImportedDatasetStore((state) => state.datasets.get(datasetId));
  const files = useMemo(() => (dataset ? fileContributions(dataset) : []), [dataset]);
  const headingId = useId();
  if (files.length === 0) return null;
  return (
    <section>
      <div className={`${SUBHEAD} flex items-baseline justify-between gap-2`}>
        <h3 id={headingId}>{DATASETS_COPY.filesHeading}</h3>
        {/* A phone has no file drag, so the hint would promise nothing there. */}
        <span className="normal-case tracking-normal max-sm:hidden">{DATASETS_COPY.filesHint}</span>
      </div>
      {reader}
      <ol aria-labelledby={headingId} className="flex flex-col">
        {files.map((file, index) => (
          <li
            // A file's place in the stack is its identity: the same name can be stacked twice.
            key={index}
            style={{ marginLeft: Math.min(index, MAX_STEPS) * STEP }}
            className={cn(
              "relative rounded-[7px] border border-border bg-card py-2 pl-[30px] pr-2.5 shadow-[0_1px_0_hsl(var(--foreground)/0.04)]",
              // Each sheet overlaps the one under it, like a stack of paper.
              index > 0 && "-mt-1",
            )}
          >
            <FileIcon aria-hidden="true" className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
            <span className="block break-all font-mono text-caption text-foreground">{file.name}</span>
            <span className="block text-xs leading-snug text-muted-foreground">{file.gave}</span>
          </li>
        ))}
      </ol>
    </section>
  );
};

/**
 * A Dataset's shape (#88, and #195: shown in the drawer's pane), in order: its stacked files and
 * what each gave, under what read them (imported only); what it can do; and how its files were
 * read: the Mapping panel (#144), imported only. What read it links to its entry in the Connector
 * library; a Dataset read as the data suggests says so in the same place.
 */
export const DatasetDetails = ({ id, row }: { id: string; row: DatasetRowModel }) => {
  useHostVaultReady();
  const connectorId = useSceneDataSourceStore((state) => state.attachedSources.get(row.sourceId)?.connectorId);
  const words = datasetCapabilities(connectorId, row.sourceId).map((capability) => CAPABILITY_WORDS[capability].word);
  const canId = useId();
  const readWithThen = useImportedDatasetStore((state) =>
    row.datasetId ? state.datasets.get(row.datasetId)?.readWith : undefined,
  );
  // As it stands now: one of Your mappings by the name it has now, or deleted since (#196).
  const saved = useSavedMappingsStore((state) => state.saved);
  const readWith = readWithNow(readWithThen, saved);
  // What read it, in the library: the Connector or the mapping whose Ready mapping read its files,
  // else the Connector it is fetched through.
  const entry = libraryEntryReading(useLibraryGroups(), { readyMappingId: readWith?.id, connectorId });
  const seeInLibrary = entry ? (
    <button type="button" onClick={() => useDatasetsDrawerStore.getState().openEntry(entry.id)} className={LINK}>
      {DATASETS_COPY.seeInLibrary}
    </button>
  ) : null;
  const [freshError, setFreshError] = useState<string | null>(null);
  const readFresh = async () => {
    if (!row.datasetId) return;
    setFreshError(null);
    const result = await rereadImportedDataset(row.datasetId, { fresh: true });
    if (!result.ok) setFreshError(result.message);
  };

  // A dropped RDF file of classes only is an empty Dataset of its Blueprint (161); it can be read
  // as a graph of its classes instead, as a drop did before, by reading the Dataset again in place.
  const declared = useImportedDatasetStore((state) => {
    const files = row.datasetId ? state.datasets.get(row.datasetId)?.files : undefined;
    return files?.length === 1 && files[0]!.declared !== undefined;
  });
  const showClasses = async () => {
    if (!row.datasetId) return;
    setFreshError(null);
    const result = await showClassesAsGraph(row.datasetId);
    if (!result.ok) setFreshError(result.message);
  };

  // Right over the files: with what they were read, or that they were read as the data suggests.
  // Read with one of Your mappings deleted since, it says so (#196): it stays as it was read, and
  // has nothing in the library to go to.
  const reader = declared ? (
    <div data-read-with="declared" className={READER}>
      <span>{DATASETS_COPY.readDeclared}</span>
      <button type="button" onClick={() => void showClasses()} className={LINK}>
        {DATASETS_COPY.showClasses}
      </button>
      {freshError ? <span role="alert" className="text-destructive">{freshError}</span> : null}
    </div>
  ) : readWith?.gone ? (
    <div data-read-with="gone" className={READER}>
      <span>{fillMessage(DATASETS_COPY.readWithGone, { name: readWith.name })}</span>
      <button type="button" onClick={() => void readFresh()} className={LINK}>
        {DATASETS_COPY.readFresh}
      </button>
      {freshError ? <span role="alert" className="text-destructive">{freshError}</span> : null}
    </div>
  ) : readWith ? (
    <div data-read-with="" className={READER}>
      <span>{fillMessage(DATASETS_COPY.readWith, { name: readWith.name })}</span>
      <button type="button" onClick={() => void readFresh()} className={LINK}>
        {DATASETS_COPY.readFresh}
      </button>
      {seeInLibrary}
      {freshError ? <span role="alert" className="text-destructive">{freshError}</span> : null}
    </div>
  ) : (
    <p data-read-with="inferred" className={READER}>
      {DATASETS_COPY.readInferredFiles}
    </p>
  );

  return (
    <div id={id} data-dataset-details="" className="flex flex-col gap-3">
      {row.datasetId ? (
        <div data-slot="files" className="empty:hidden">
          <StackedFiles datasetId={row.datasetId} reader={reader} />
        </div>
      ) : entry ? (
        // A Live dataset has no files: the Connector it is fetched through stands in their place.
        <div data-read-with="fetched" className={cn(READER, "mb-0")}>
          <span>{fillMessage(DATASETS_COPY.fetchedBy, { name: entry.name })}</span>
          {seeInLibrary}
        </div>
      ) : null}
      {words.length > 0 ? (
        <section>
          <h3 id={canId} className={SUBHEAD}>
            {DATASETS_COPY.canDo}
          </h3>
          <ul aria-labelledby={canId} className="flex flex-wrap gap-1.5">
            {words.map((word) => (
              <li
                key={word}
                className="rounded-md border border-border px-2 py-0.5 font-mono text-xs text-foreground"
              >
                {word}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <div data-slot="mapping" className="empty:hidden">
        {row.datasetId ? <MappingPanel datasetId={row.datasetId} /> : null}
      </div>
      {row.type === "Live" && row.nodeCount === 0 ? (
        <p className="text-caption leading-snug text-muted-foreground">{DATASETS_COPY.liveEmpty}</p>
      ) : null}
      {removable(row) ? (
        <div>
          <button type="button" onClick={() => removeFromScene(row)} className={LINK}>
            {DATASETS_COPY.removeInPane}
          </button>
        </div>
      ) : null}
    </div>
  );
};
