import { BadgeCheck, EyeOff, FileJson, Globe } from "lucide-react";
import { useId } from "react";
import { Link } from "react-router-dom";

import { DatasetActions } from "./DatasetActions";
import { LazyBlueprintFace } from "./LazyBlueprintFace";
import type { DatasetCardModel, DatasetFile, DatasetReadBy } from "./overviewModel";
import { showDatasetInScene } from "./sceneReturn";

import type { ConnectorEntryKind } from "@/entities/query/model/connectorEntries";
import { fillMessage, fillPlural } from "@/features/datasets/drawer/datasetsCopy";
import { CapabilityChips } from "@/features/datasets/library/CapabilityList";
import { useScenePath } from "@/features/shell/workbench/sceneBehind";
import { datasetPageHref, type DatasetPagePart } from "@/features/workspace-pages/datasetPage";
import { WORKSPACE_COPY } from "@/shared/copy/workspaceCopy";
import { formatFileSize } from "@/shared/lib/formatting";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/primitives/button";
import { Card } from "@/shared/ui/primitives/card";

const COPY = WORKSPACE_COPY.card;

const TEXT_LINK =
  "rounded-sm text-foreground underline decoration-foreground/30 underline-offset-[3px] hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const BADGE =
  "inline-flex h-[18px] shrink-0 items-center gap-1 rounded-full border px-1.5 text-xs font-medium leading-none";

/** Official, Private or Pro, as the Connector library badges a Connector. One of Your mappings carries none. */
const ConnectorBadge = ({ kind }: { kind: ConnectorEntryKind }) =>
  kind === "official" ? (
    <span className={cn(BADGE, "border-border text-foreground")}>
      <BadgeCheck aria-hidden="true" className="h-3 w-3" />
      {COPY.badge.official}
    </span>
  ) : (
    <span className={cn(BADGE, "border-dashed border-input text-muted-foreground")}>{COPY.badge[kind]}</span>
  );

/** "Read with Graphify, Official", "Fetched by Wikidata, Official", or how its files were read. */
export const ReadLine = ({ readBy }: { readBy: DatasetReadBy }) => {
  if (readBy.how === "inferred") {
    return (
      <p data-read-by="" className="text-sm text-muted-foreground">
        {COPY.inferred}
      </p>
    );
  }
  if (readBy.how === "mapping-gone") {
    // One of Your mappings read it, and was deleted since (#196): it stays as it was read.
    return (
      <p data-read-by="gone" className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm">
        <span className="text-muted-foreground">{COPY.mappingGone}</span>
        <span className="font-medium text-foreground">{fillMessage(COPY.mappingGoneName, { name: readBy.name })}</span>
      </p>
    );
  }
  return (
    <p data-read-by="" className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm">
      <span className="text-muted-foreground">
        {readBy.how === "your-mapping" ? COPY.yourMapping : readBy.by === "fetching" ? COPY.fetchedBy : COPY.readWith}
      </span>
      <span className="font-medium text-foreground">{readBy.name}</span>
      {readBy.how === "connector" ? <ConnectorBadge kind={readBy.kind} /> : null}
    </p>
  );
};

const TAG =
  "inline-flex h-[18px] shrink-0 items-center gap-1 rounded bg-muted px-1.5 text-xs font-medium leading-none text-muted-foreground";

/** Imported or Live, with the Live dot the Scene card uses. */
export const TypeTag = ({ type }: { type: DatasetCardModel["type"] }) => (
  <span data-type-tag="" className={TAG}>
    {type === "Live" ? <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> : null}
    {type === "Live" ? COPY.live : COPY.imported}
  </span>
);

/** Hidden in the Scene with its eye: said with the drawer's own word, and how to show it again. */
export const HiddenTag = () => (
  <span data-hidden-tag="" title={COPY.hiddenTitle} className={TAG}>
    <EyeOff aria-hidden="true" className="h-3 w-3" />
    {COPY.hidden}
    <span className="sr-only">{COPY.hiddenTitle}</span>
  </span>
);

/** A file's size as dropped, beside its name; nothing when no size was noted, or it is no size. */
const FileSize = ({ bytes }: { bytes: number | undefined }) => {
  const size = bytes === undefined ? null : formatFileSize(bytes);
  return size === null ? null : (
    <span data-file-size="" className="shrink-0 font-mono text-xs text-muted-foreground">
      {size}
    </span>
  );
};

/**
 * Its files as chips, or "No files. It is fetched." A chip names its file and says its size as
 * dropped; a file whose size nothing noted shows its name alone.
 */
const FileChips = ({ live, files, bundledSample }: { live: boolean; files: DatasetFile[]; bundledSample: boolean }) => {
  if (live) {
    return (
      <p
        data-no-files=""
        className="inline-flex items-center gap-1.5 self-start rounded-md border border-dashed border-input px-1.5 py-0.5 text-caption text-muted-foreground"
      >
        <Globe aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
        {COPY.noFiles}
      </p>
    );
  }
  if (files.length === 0) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <ul aria-label={COPY.files} className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
        {files.map((file, index) => (
          <li
            // A file's place among its Dataset's files is its identity: one name can be read twice.
            key={index}
            className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md border border-border bg-background/60 px-1.5 py-0.5"
          >
            <FileJson aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span title={file.name} className="min-w-0 truncate font-mono text-xs text-foreground">
              {file.name}
            </span>
            <FileSize bytes={file.bytes} />
          </li>
        ))}
      </ul>
      {bundledSample ? (
        <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
          {COPY.bundledSample}
        </span>
      ) : null}
    </div>
  );
};

/**
 * "393 nodes · 515 links · 4 kinds · 9 relations", with "so far" on a live Dataset (what was
 * fetched) and "none in the Scene" on a hidden one (its own counts, which the strip leaves out).
 */
export const countWords = ({ counts, type, hidden }: DatasetCardModel): string[] => [
  fillPlural(COPY.nodes, counts.nodes),
  fillPlural(COPY.links, counts.links),
  fillPlural(COPY.kindCount, counts.kinds),
  fillPlural(COPY.relationCount, counts.relations),
  ...(type === "Live" ? [COPY.soFar] : []),
  ...(hidden ? [COPY.noneInScene] : []),
];

/** The parts of a Dataset's page a card links to. A live Dataset has no Files part. */
const partsOf = (dataset: DatasetCardModel): { part: DatasetPagePart; label: string }[] =>
  dataset.type === "Live"
    ? [
        { part: "records", label: COPY.records },
        { part: "mapping", label: COPY.shapeSoFar },
      ]
    : [
        { part: "records", label: COPY.records },
        { part: "files", label: COPY.filesPart },
        { part: "mapping", label: COPY.mapping },
      ];

/**
 * A Dataset on the Workspace overview (#204, variant B of #203): its Blueprint as the card's face,
 * then its colour and name, Imported or Live, what read it, its files, its counts and its
 * Capabilities. Open goes back to the Scene with the Datasets drawer on it; Hide and Remove act on its
 * Dataset from the card (#219). Its name and the links under it open its page (#205) on Records, Files or
 * Mapping, and a kind or a relation picked on its Blueprint opens that table there.
 */
export const DatasetCard = ({ dataset }: { dataset: DatasetCardModel }) => {
  const scenePath = useScenePath();
  const headingId = useId();
  const live = dataset.type === "Live";
  const parts = partsOf(dataset).map(({ part, label }) => ({
    part,
    label,
    href: datasetPageHref(dataset.sourceId, { part }),
  }));
  const pageHref = datasetPageHref(dataset.sourceId, { part: "records" });

  return (
    <Card
      role="group"
      aria-labelledby={headingId}
      data-dataset-card={dataset.sourceId}
      // A Dataset with nothing to draw has a short face, and its card is as tall as what it says:
      // it does not stretch to a full card beside it and stand half empty.
      className={cn("flex min-w-0 flex-col overflow-hidden", dataset.blueprint.kinds.length === 0 && "self-start")}
    >
      <LazyBlueprintFace
        view={dataset.blueprint}
        label={fillMessage(live ? COPY.blueprintOfSoFar : COPY.blueprintOf, { name: dataset.name })}
        eyebrow={live ? COPY.blueprintSoFar : COPY.blueprint}
        empty={live ? COPY.nothingFetched : COPY.nothingInScene}
        hrefOf={(table) => datasetPageHref(dataset.sourceId, { part: "records", table })}
      />
      <div className="flex flex-1 flex-col gap-2.5 p-5">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span
            aria-hidden="true"
            className="h-3 w-3 shrink-0 translate-y-px rounded-[4px]"
            style={{ backgroundColor: dataset.tone }}
          />
          <h3 id={headingId} className="min-w-0 break-words font-serif text-xl font-normal leading-tight">
            <Link
              to={pageHref}
              className="rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {dataset.name}
            </Link>
          </h3>
          <TypeTag type={dataset.type} />
          {dataset.hidden ? <HiddenTag /> : null}
        </div>
        {dataset.readBy ? <ReadLine readBy={dataset.readBy} /> : null}
        <FileChips live={live} files={dataset.files} bundledSample={dataset.bundledSample} />
        <p data-counts="" className="font-mono text-xs text-muted-foreground">
          {countWords(dataset).join(" · ")}
        </p>
        {dataset.capabilities.length + dataset.tools.length > 0 ? (
          // The library's own chips (#195): a Tool its Connector adds is a chip of its own.
          <CapabilityChips label={COPY.canDo} capabilities={dataset.capabilities} tools={dataset.tools} />
        ) : null}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-2">
          <span data-page-links="" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {parts.map(({ part, label, href }) => (
              <Link key={part} to={href} className={TEXT_LINK}>
                {label}
              </Link>
            ))}
          </span>
          <span className="ml-auto flex items-center gap-1.5">
          <DatasetActions row={dataset.row} />
          <Button asChild variant="outline" size="sm" className="max-sm:h-9">
            <Link
              to={scenePath}
              aria-label={fillMessage(COPY.openTitle, { name: dataset.name })}
              title={fillMessage(COPY.openTitle, { name: dataset.name })}
              onClick={showDatasetInScene(dataset.sourceId)}
            >
              {COPY.open}
            </Link>
          </Button>
          </span>
        </div>
      </div>
    </Card>
  );
};
