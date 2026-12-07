import { ArrowUpRight } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { queriesFetching } from "./datasetPageModel";

import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { fillMessage, fillPlural } from "@/features/datasets/drawer/datasetsCopy";
import { MeaningLegend } from "@/features/datasets/library/MeaningLegend";
import { kindSentences, leftOutSentence, relationSentence, SLOT_WORDS, type Segment } from "@/features/datasets/mapping/mappingSentences";
import { mappingView, type MapView, type MappingView } from "@/features/datasets/mapping/mappingView";
import { ReadOnlySentence } from "@/features/datasets/mapping/SentenceChips";
import { useScenePath } from "@/features/shell/workbench/sceneBehind";
import { DATASET_PAGE_COPY } from "@/features/workspace-pages/datasetPageCopy";
import { BlueprintFace, type MapPick } from "@/features/workspace-pages/overview/BlueprintFace";
import { ReadLine } from "@/features/workspace-pages/overview/DatasetCard";
import type { DatasetCardModel } from "@/features/workspace-pages/overview/overviewModel";
import { showMappingInScene, showQueriesInScene } from "@/features/workspace-pages/overview/sceneReturn";
import { WORKSPACE_COPY } from "@/shared/copy/workspaceCopy";
import { cn } from "@/shared/lib/utils";

const COPY = DATASET_PAGE_COPY.mapping;
const SUBHEAD = "font-mono text-2xs uppercase tracking-[0.08em] text-muted-foreground";
const TEXT_LINK =
  "inline-flex items-center gap-1 self-start rounded-sm text-sm text-foreground underline decoration-foreground/30 underline-offset-[3px] hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** The map at full size: about three quarters of its width, from 260 px on a phone to 560 on a wide screen. */
const mapHeight = (width: number): number => Math.round(Math.min(560, Math.max(260, width * 0.72)));

/**
 * A sentence read only: a chip is a value here, and a chip that only offers a correction ("+ field",
 * "+ place") is left out, since nothing is corrected on the page.
 */
const readOnly = (segments: readonly Segment[]): Segment[] =>
  segments.filter(
    (segment) => segment.type !== "chip" || (!segment.slot.startsWith("addgroup|") && segment.text !== SLOT_WORDS.addPlace),
  );

/** How many kinds and relations the map draws, and that a pick lights up its sentence. */
const MapHead = ({ view, live }: { view: MapView; live: boolean }) => (
  <div className="flex flex-wrap items-baseline gap-x-2">
    <h2 className={SUBHEAD}>{live ? COPY.blueprintSoFar : COPY.blueprint}</h2>
    <span className="text-caption text-muted-foreground">
      {fillMessage(COPY.counts, {
        kinds: fillPlural(COPY.kinds, view.kinds.length),
        relations: fillPlural(COPY.relations, view.relations.length),
      })}
      {live ? null : ` ${COPY.pick}`}
    </span>
  </div>
);

/** The map's own frame on the page, and its legend under it. */
const PageMap = ({
  view,
  label,
  live,
  picked,
  onPick,
}: {
  view: MapView;
  label: string;
  live: boolean;
  picked?: MapPick | null;
  onPick?: (pick: MapPick) => void;
}) => (
  <div className="flex min-w-0 flex-col gap-2.5 lg:sticky lg:top-4 lg:self-start">
    <MapHead view={view} live={live} />
    <BlueprintFace
      view={view}
      label={label}
      empty={COPY.nothingYet}
      heightOf={mapHeight}
      picked={picked}
      onPick={onPick}
      className={cn("overflow-hidden rounded-xl border bg-card", live ? "border-dashed border-input" : "border-border")}
    />
    <MeaningLegend
      summary={{ relations: view.relations.map((relation) => ({ character: relation.meaning })) }}
      className="text-caption"
    />
  </div>
);

/** A kind's name over its sentences: a button that picks it, as its circle on the map does. */
const KindSentences = ({
  view,
  kind,
  picked,
  onPick,
}: {
  view: MappingView;
  kind: MappingView["kinds"][number];
  picked: MapPick | null;
  onPick: (pick: MapPick) => void;
}) => {
  const on = picked?.type === "kind" && picked.key === kind.key;
  return (
    <li data-kind={kind.key} className={cn("rounded-lg px-2 py-1 transition-colors", on && "bg-ring/10 ring-1 ring-ring/40")}>
      <button
        type="button"
        aria-pressed={on}
        onClick={() => onPick({ type: "kind", key: kind.key })}
        className="flex items-baseline gap-2 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span aria-hidden="true" className={cn("h-2 w-2 shrink-0 rounded-full", on ? "bg-ring" : "bg-foreground/40")} />
        <span className={cn("font-serif text-lg", on ? "text-signal" : "text-foreground")}>{kind.name}</span>
        <span className="font-mono text-xs text-muted-foreground">{kind.count.toLocaleString("en-US")}</span>
      </button>
      <div className="pl-4">
        {kindSentences(view, kind).map((segments, index) => (
          <ReadOnlySentence key={index} segments={readOnly(segments)} className="text-base leading-8" />
        ))}
      </div>
    </li>
  );
};

/** An imported Dataset's Mapping: the map beside the sentences, read only, and the way to correct it. */
const ImportedMapping = ({ dataset }: { dataset: DatasetCardModel }) => {
  const imported = useImportedDatasetStore((state) => state.datasets.get(dataset.sourceId));
  const scenePath = useScenePath();
  // The Dataset's own Mapping as it reads now: what a correction changed is marked, and undone,
  // in the Mapping panel, so the page reads it with nothing to compare against and re-reads no file.
  const view = useMemo(() => (imported ? mappingView(imported, imported.fileMapping) : null), [imported]);
  const [picked, setPicked] = useState<MapPick | null>(null);
  if (!imported || !view) return <p className="text-sm text-muted-foreground">{DATASET_PAGE_COPY.files.noFiles}</p>;
  const pick = (next: MapPick) =>
    setPicked((current) => (current?.type === next.type && current.key === next.key ? null : next));
  const leftOut = leftOutSentence(view);
  return (
    <div data-mapping-part="" className="grid grid-cols-1 gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <PageMap view={view} label={fillMessage(WORKSPACE_COPY.card.blueprintOf, { name: dataset.name })} live={false} picked={picked} onPick={pick} />
      <div className="flex min-w-0 flex-col gap-5">
        <div className="flex flex-col gap-1">
          <h2 className={SUBHEAD}>{fillPlural(COPY.howRead, view.fileCount)}</h2>
          {dataset.readBy ? <ReadLine readBy={dataset.readBy} /> : null}
        </div>
        <ul data-mapping-sentences="" className="flex flex-col gap-2">
          {view.kinds.map((kind) => (
            <KindSentences key={kind.key} view={view} kind={kind} picked={picked} onPick={pick} />
          ))}
        </ul>
        {view.relations.length > 0 ? (
          <section className="flex flex-col gap-1">
            <h3 className="px-2 font-serif text-lg font-normal text-foreground">{COPY.relationsHeading}</h3>
            <ul className="flex flex-col gap-0.5">
              {view.relations.map((relation) => {
                const on = picked?.type === "relation" && picked.key === relation.key;
                return (
                  <li
                    key={relation.key}
                    data-relation={relation.key}
                    data-picked={on ? "true" : undefined}
                    className={cn("rounded-lg px-2 transition-colors", on && "bg-ring/10 ring-1 ring-ring/40")}
                  >
                    <ReadOnlySentence segments={readOnly(relationSentence(view, relation))} className="text-base leading-8" />
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
        {leftOut ? <ReadOnlySentence segments={leftOut} className="px-2 text-sm text-muted-foreground" /> : null}
        <div className="flex flex-col gap-1.5 border-t border-border pt-4">
          <Link to={scenePath} onClick={showMappingInScene(dataset.sourceId)} data-open-mapping-panel="" className={TEXT_LINK}>
            {COPY.openPanel}
            <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
          </Link>
          <p className="text-caption text-muted-foreground">{COPY.readOnly}</p>
        </div>
      </div>
    </div>
  );
};

/** A live Dataset's shape so far: the Blueprint of what it fetched, and why there is no Mapping. */
const LiveShape = ({ dataset }: { dataset: DatasetCardModel }) => {
  const scenePath = useScenePath();
  const queries = useNamedQueryStore((state) => state.queries);
  const count = queriesFetching(queries, dataset.sourceId).length;
  return (
    <div data-mapping-part="live" className="grid grid-cols-1 gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <PageMap view={dataset.blueprint} label={fillMessage(WORKSPACE_COPY.card.blueprintOfSoFar, { name: dataset.name })} live />
      <div className="flex min-w-0 flex-col gap-3">
        <h2 className={SUBHEAD}>{COPY.howLive}</h2>
        {dataset.readBy ? <ReadLine readBy={dataset.readBy} /> : null}
        <p className="max-w-prose text-base leading-7 text-foreground">
          {fillMessage(COPY.live, { name: dataset.name, queries: fillPlural(DATASET_PAGE_COPY.records.queries, count) })}
        </p>
        <Link to={scenePath} onClick={showQueriesInScene} className={TEXT_LINK}>
          {COPY.liveQueries}
          <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
        </Link>
      </div>
    </div>
  );
};

/**
 * A Dataset's Mapping (#205): the Blueprint map at full size beside the sentences, read only
 * (#203 ruling 13), with the way to the Mapping panel in the Scene, the one place a correction is
 * made. A pick on the map lights up its sentence. A live Dataset has no files and no Mapping: its
 * part is its shape so far.
 */
export const MappingPart = ({ dataset }: { dataset: DatasetCardModel }) =>
  dataset.type === "Live" ? <LiveShape dataset={dataset} /> : <ImportedMapping dataset={dataset} />;
