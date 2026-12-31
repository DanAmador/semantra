import { ArrowLeft, Lock } from "lucide-react";
import { useRef, type MouseEvent, type RefObject } from "react";
import { Link, useParams } from "react-router-dom";

import { CONNECTORS_COPY } from "./connectorsCopy";
import { connectorPageId, entryOfPage, pageCapabilities } from "./connectorsPageModel";
import { useConnectorsLibrary } from "./useConnectorsLibrary";
import { CONNECTORS_BACK_FOCUS, useTitleFocusOnOpen } from "./useTitleFocusOnOpen";

import { fillMessage, fillPlural } from "@/features/datasets/drawer/datasetsCopy";
import { CapabilityList } from "@/features/datasets/library/CapabilityList";
import { EntryBadge } from "@/features/datasets/library/EntryBadge";
import { EntrySentences } from "@/features/datasets/library/EntrySentences";
import { LIBRARY_COPY } from "@/features/datasets/library/libraryCopy";
import {
  entryBlueprint,
  entryEyebrow,
  entryMeta,
  entryNotOffered,
  entryReads,
  entryTakes,
  entryTools,
  type LibraryEntry,
} from "@/features/datasets/library/libraryEntries";
import { MeaningLegend } from "@/features/datasets/library/MeaningLegend";
import { BlueprintPreview } from "@/features/datasets/mapping/BlueprintPreview";
import { isPlainClick } from "@/features/shell/workbench/focusInScene";
import { useScenePath } from "@/features/shell/workbench/sceneBehind";
import { Workbench } from "@/features/shell/workbench/Workbench";
import { ROUTES } from "@/shared/config/routes";
import { cn } from "@/shared/lib/utils";
import { PageError } from "@/shared/ui/PageError";
import { Button } from "@/shared/ui/primitives/button";
import { Card } from "@/shared/ui/primitives/card";

/** The Blueprint on a Connector's page, with room: taller than the drawer's pane draws it. */
const PAGE_MAP_HEIGHT = 420;

const SUBHEAD = "font-mono text-[10px] uppercase tracking-[0.08em] text-muted-foreground";
const LINK_RING = "rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Over the title: the way back to every Connector, and what this one is and how it works. */
const Above = ({ eyebrow }: { eyebrow?: string }) => (
  <>
    <Link
      to={ROUTES.connectors}
      data-connectors-crumb=""
      className={cn(LINK_RING, "-ml-1 inline-flex items-center gap-1 self-start px-1 text-[13px] text-muted-foreground hover:text-foreground")}
    >
      <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
      {CONNECTORS_COPY.allConnectors}
    </Link>
    {eyebrow ? <p className={cn(SUBHEAD, "mt-2")}>{eyebrow}</p> : null}
  </>
);

/** Its Blueprint, drawn from its summary with nothing loaded: tagged Preview, or Sample for one that fetches. */
const Blueprint = ({ entry }: { entry: LibraryEntry }) => {
  const blueprint = entryBlueprint(entry);
  return (
    <Card data-entry-blueprint="" className="flex min-w-0 flex-col gap-2 p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <h2 className={SUBHEAD}>{LIBRARY_COPY.blueprint}</h2>
        {blueprint ? (
          <>
            <span
              data-blueprint-tag=""
              className="rounded-full border border-dashed border-input px-1.5 text-[10.5px] leading-4 text-muted-foreground"
            >
              {blueprint.sample ? LIBRARY_COPY.tagSample : LIBRARY_COPY.tagPreview}
            </span>
            <span className="text-[12px] text-muted-foreground">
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
          <BlueprintPreview summary={blueprint.summary} height={PAGE_MAP_HEIGHT} caption={blueprint.sample ?? null} />
          <MeaningLegend summary={blueprint.summary} />
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{LIBRARY_COPY.noBlueprint}</p>
      )}
    </Card>
  );
};

/**
 * "Use it in the Scene": to the Scene, where the Datasets drawer opens on this entry, with its drop
 * zone or its search. The Scene's own action, loaded and queued only on the click
 * (`openEntryInScene`), so the page itself carries nothing of the Scene.
 */
const UseInScene = ({ entry }: { entry: LibraryEntry }) => {
  const scenePath = useScenePath();
  const onClick = (event: MouseEvent) => {
    if (!isPlainClick(event)) return;
    void import("./openEntryInScene").then((module) => module.openEntryInScene(entry.id));
  };
  return (
    <Button asChild>
      <Link
        to={scenePath}
        onClick={onClick}
        data-use-in-scene=""
        title={fillMessage(CONNECTORS_COPY.useInSceneTitle, { name: entry.name })}
      >
        {CONNECTORS_COPY.useInScene}
      </Link>
    </Button>
  );
};

/** A Pro connector without Pro: what it is stays in view, and in the place of using it, what Pro includes. */
const ProLock = ({ name }: { name: string }) => (
  <Card data-entry-locked="" className="p-4 sm:p-5">
    <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
      <Lock aria-hidden="true" className="h-3.5 w-3.5" /> {fillMessage(LIBRARY_COPY.proTitle, { name })}
    </p>
    <p className="mt-1 text-sm text-muted-foreground">{LIBRARY_COPY.proSays}</p>
  </Card>
);

/** No Connector answers this address: there never was one, or it is not available here. Said the same either way. */
const NotFound = ({ titleRef }: { titleRef: RefObject<HTMLHeadingElement> }) => (
  <Workbench
    title={CONNECTORS_COPY.notFound.title}
    above={<Above />}
    titleRef={titleRef}
    width="wide"
    backFocus={CONNECTORS_BACK_FOCUS}
  >
    <PageError
      data-connector-not-found=""
      title={CONNECTORS_COPY.notFound.title}
      description={CONNECTORS_COPY.notFound.body}
      back={
        <Button asChild variant="outline">
          <Link to={ROUTES.connectors}>{CONNECTORS_COPY.notFound.back}</Link>
        </Button>
      }
    />
  </Workbench>
);

/**
 * One Connector's page at `/connectors/:id` (#201), its own link, where a published community
 * connector will live later: what it takes, its Capabilities, its Blueprint with room, its
 * sentences, and "Use it in the Scene". The words are the drawer pane's (`EntryPane`), read from
 * the entry. A private Connector that is not available here is in no group, so its address
 * answers as one that never was. Public and with no Scene, as the Connectors page is.
 */
export const ConnectorPage = () => {
  const { id = "" } = useParams<{ id: string }>();
  const { groups, settled } = useConnectorsLibrary();
  const entry = entryOfPage(groups, id);
  const titleRef = useRef<HTMLHeadingElement>(null);
  // Once per address: a page read from this browser keeps the title it focused while reading.
  useTitleFocusOnOpen(id);
  if (!entry) {
    if (settled) return <NotFound titleRef={titleRef} />;
    return (
      <Workbench
        title={CONNECTORS_COPY.title}
        above={<Above />}
        titleRef={titleRef}
        width="wide"
        backFocus={CONNECTORS_BACK_FOCUS}
      >
        <p role="status" className="text-sm text-muted-foreground">
          {CONNECTORS_COPY.reading}
        </p>
      </Workbench>
    );
  }
  const locked = entry.type === "connector" && entry.locked;
  return (
    <Workbench
      title={entry.name}
      heading={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="min-w-0 break-words">{entry.name}</span>
          <EntryBadge entry={entry} />
        </span>
      }
      above={<Above eyebrow={entryEyebrow(entry)} />}
      description={entryTakes(entry).about}
      action={locked ? undefined : <UseInScene entry={entry} />}
      titleRef={titleRef}
      width="wide"
      backFocus={CONNECTORS_BACK_FOCUS}
    >
      <div
        data-connector-page={connectorPageId(entry)}
        className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]"
      >
        <Blueprint entry={entry} />
        <div className="flex min-w-0 flex-col gap-6">
          {locked ? <ProLock name={entry.name} /> : null}
          <Card className="p-4 sm:p-5">
            <CapabilityList
              capabilities={pageCapabilities(entry)}
              reads={entryReads(entry)}
              tools={entryTools(entry)}
              notOffered={entryNotOffered(entry)}
              headingLevel={2}
            />
          </Card>
          <Card className="flex flex-col gap-3 p-4 sm:p-5">
            <EntrySentences entry={entry} headingLevel={2} defaultOpen />
            <p data-entry-meta="" className="text-[12px] leading-snug text-muted-foreground">
              {entryMeta(entry)}
            </p>
          </Card>
        </div>
      </div>
    </Workbench>
  );
};
