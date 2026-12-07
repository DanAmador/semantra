import type { CSSProperties } from "react";

import { CapabilityList } from "./CapabilityList";
import { EntryBadge } from "./EntryBadge";
import { EntrySentences } from "./EntrySentences";
import { EntryUse } from "./EntryUse";
import { LIBRARY_COPY } from "./libraryCopy";
import {
  entryBlueprint,
  entryCapabilities,
  entryEyebrow,
  entryMeta,
  entryNotOffered,
  entryReads,
  entryTakes,
  entryTools,
  type EntryDataset,
  type LibraryEntry,
} from "./libraryEntries";
import { MappingActions } from "./MappingActions";
import { MeaningLegend } from "./MeaningLegend";

import { DATASETS_COPY, fillMessage, fillPlural } from "@/features/datasets/drawer/datasetsCopy";
import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { PaneFrame, PANE_SUBHEAD } from "@/features/datasets/drawer/PaneFrame";
import type { PanePlacement } from "@/features/datasets/drawer/panePlacement";
import { BlueprintPreview } from "@/features/datasets/mapping/BlueprintPreview";

/** The Blueprint preview's height in the pane, in px: larger than the Mapping panel's map. */
const PANE_MAP_HEIGHT = 280;

/**
 * An entry's Blueprint (#193, #195), drawn from its summary with nothing loaded: tagged Preview, or
 * Sample for a Connector that fetches, whose Blueprint is a small one written by hand.
 */
const EntryBlueprint = ({ entry }: { entry: LibraryEntry }) => {
  const blueprint = entryBlueprint(entry);
  return (
    <section data-entry-blueprint="" className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <h4 className={PANE_SUBHEAD}>
          {LIBRARY_COPY.blueprint}
        </h4>
        {blueprint ? (
          <>
            <span
              data-blueprint-tag=""
              className="rounded-full border border-dashed border-input px-1.5 text-xs leading-4 text-muted-foreground"
            >
              {blueprint.sample ? LIBRARY_COPY.tagSample : LIBRARY_COPY.tagPreview}
            </span>
            <span className="text-xs text-muted-foreground">
              {fillMessage(LIBRARY_COPY.blueprintCounts, {
                kinds: fillPlural(LIBRARY_COPY.kindCount, blueprint.summary.kinds.length),
                relations: fillPlural(LIBRARY_COPY.relationCount, blueprint.summary.relations.length),
              })}
            </span>
          </>
        ) : null}
      </div>
      {blueprint ? (
        <>
          <BlueprintPreview summary={blueprint.summary} height={PANE_MAP_HEIGHT} caption={blueprint.sample ?? null} />
          <MeaningLegend summary={blueprint.summary} />
        </>
      ) : (
        <p className="text-caption leading-snug text-muted-foreground">{LIBRARY_COPY.noBlueprint}</p>
      )}
    </section>
  );
};

/**
 * The Datasets an entry read, each with its files by name (#195): which files are read with this
 * Connector or mapping, said where the Connector is. Each Dataset's name goes to its row on the In
 * the Scene face. One a Connector fetches has no files, and says it is fetched. One with no node in
 * the Scene (hidden with its eye, or nothing fetched yet) says so.
 */
const EntryInScene = ({ datasets }: { datasets: readonly EntryDataset[] }) =>
  datasets.length === 0 ? null : (
    <section data-entry-datasets="" className="flex flex-col gap-1.5">
      <h4 className={PANE_SUBHEAD}>{LIBRARY_COPY.itsDatasets}</h4>
      <ul className="flex flex-col gap-1">
        {datasets.map((dataset) => (
          <li key={dataset.sourceId} className="rounded-[7px] border border-border bg-card px-2.5 py-1.5 text-caption leading-snug">
            <button
              type="button"
              title={fillMessage(LIBRARY_COPY.inSceneOpen, { name: dataset.name })}
              onClick={() => useDatasetsDrawerStore.getState().openDataset(dataset.sourceId)}
              className="max-w-full break-words rounded text-left font-medium text-foreground underline decoration-foreground/30 underline-offset-2 hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:py-2"
            >
              {dataset.name}
            </button>
            {dataset.fileNames.length > 0 ? (
              <>
                <span className="block text-xs text-muted-foreground">
                  {fillPlural(DATASETS_COPY.fileCount, dataset.fileNames.length)}
                </span>
                <ul className="font-mono text-xs text-foreground">
                  {dataset.fileNames.map((name, index) => (
                    // A file's place among the files is its identity: the same name can be stacked twice.
                    <li key={index} className="break-all">
                      {name}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <span className="block text-xs text-muted-foreground">{LIBRARY_COPY.inSceneFetched}</span>
            )}
            {dataset.nodeCount === 0 ? (
              <span data-entry-dataset-empty="" className="block text-xs text-muted-foreground">
                {LIBRARY_COPY.inSceneNothing}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );

/**
 * A Connector library entry in the drawer's pane (#195): what it takes, the Datasets it read, its
 * Blueprint, its Capabilities spelled out, how it reads a file, and at the foot, how to use it. The
 * same for an official, a private and a Pro connector and for one of Your mappings; everything it
 * says of a Connector comes from that Connector's entry.
 */
export const EntryPane = ({
  entry,
  datasets,
  placement,
  frame,
  tall,
  onCloseDrawer,
}: {
  entry: LibraryEntry;
  /** The Datasets it read, or fetches (`entryDatasets`). */
  datasets: readonly EntryDataset[];
  placement: PanePlacement;
  frame: CSSProperties | undefined;
  tall: boolean;
  onCloseDrawer: () => void;
}) => (
  <PaneFrame
    placement={placement}
    frame={frame}
    tall={tall}
    label={fillMessage(LIBRARY_COPY.paneLabel, { name: entry.name })}
    name={entry.name}
    faceName={DATASETS_COPY.faceLibrary}
    face="library"
    eyebrow={entryEyebrow(entry)}
    badge={<EntryBadge entry={entry} />}
    // One of Your mappings is renamed and deleted from its pane (#196).
    about={entry.type === "mapping" ? <MappingActions entry={entry} datasets={datasets} /> : undefined}
    // What it takes, in a sentence. It scrolls with the rest, so the Blueprint keeps the pane's height.
    lead={
      <p data-entry-about="" className="-mb-1 text-sm leading-snug text-muted-foreground">
        {entryTakes(entry).about}
      </p>
    }
    foot={<EntryUse entry={entry} />}
    onCloseDrawer={onCloseDrawer}
  >
    <EntryInScene datasets={datasets} />
    <EntryBlueprint entry={entry} />
    <CapabilityList
      capabilities={entryCapabilities(entry)}
      reads={entryReads(entry)}
      tools={entryTools(entry)}
      notOffered={entryNotOffered(entry)}
    />
    <EntrySentences entry={entry} />
    <p data-entry-meta="" className="text-xs leading-snug text-muted-foreground">
      {entryMeta(entry)}
    </p>
  </PaneFrame>
);
