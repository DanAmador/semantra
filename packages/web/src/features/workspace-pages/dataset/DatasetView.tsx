import { ArrowLeft, ChevronsUpDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";

import { datasetPageViewOf, useDatasetPageStore, type DatasetPageView } from "./datasetPageStore";
import { FilesPart } from "./FilesPart";
import { MappingPart } from "./MappingPart";
import { RecordsPart } from "./RecordsPart";

import { fillMessage } from "@/features/datasets/drawer/datasetsCopy";
import { CapabilityChips } from "@/features/datasets/library/CapabilityList";
import { RECORDS_SEARCH_PARAM } from "@/features/datasets/records/recordsPage";
import { endRecordsTrip, isReturningTo } from "@/features/datasets/records/recordsTrip";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { focusOnceInReach } from "@/features/shell/workbench/focusInScene";
import { useScenePath } from "@/features/shell/workbench/sceneBehind";
import { Workbench } from "@/features/shell/workbench/Workbench";
import { datasetPageHref, datasetPagePart, type DatasetPagePart } from "@/features/workspace-pages/datasetPage";
import { DATASET_PAGE_COPY } from "@/features/workspace-pages/datasetPageCopy";
import { countWords, HiddenTag, ReadLine, TypeTag } from "@/features/workspace-pages/overview/DatasetCard";
import { FILTER_ABOVE, FILTER_COPY, filterDatasets } from "@/features/workspace-pages/overview/datasetFilter";
import type { DatasetCardModel } from "@/features/workspace-pages/overview/overviewModel";
import { WORKSPACE_LINE } from "@/features/workspace-pages/overview/sceneReturn";
import { useDatasetPage, type DatasetChoice } from "@/features/workspace-pages/overview/useWorkspaceOverview";
import { WORKSPACE_COPY } from "@/shared/copy/workspaceCopy";
import { ROUTES } from "@/shared/config/routes";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/primitives/button";
import { Card } from "@/shared/ui/primitives/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/primitives/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/primitives/tabs";

const COPY = DATASET_PAGE_COPY;

/** What takes the focus as the page opens: its title, or the table a row was shown from. */
const TITLE = "h1[data-page-title]";
const RECORDS_GRID = "[data-dataset-page] [data-records-grid]";

/** The parts a Dataset has, in order: a live one has no files, and its Mapping is its shape so far. */
const partsOf = (dataset: DatasetCardModel): { part: DatasetPagePart; label: string; count?: number }[] =>
  dataset.type === "Live"
    ? [
        { part: "records", label: COPY.parts.records, count: dataset.counts.nodes },
        { part: "mapping", label: COPY.parts.shapeSoFar },
      ]
    : [
        { part: "records", label: COPY.parts.records, count: dataset.counts.nodes },
        { part: "files", label: COPY.parts.files, count: dataset.files.length },
        { part: "mapping", label: COPY.parts.mapping },
      ];

/** Where a part's tab goes: Records to the table and search it last showed, the others to their address. */
const partHref = (sourceId: string, part: DatasetPagePart, view: DatasetPageView): string => {
  if (part !== "records") return datasetPageHref(sourceId, { part });
  const { table, search } = view.records;
  const href = datasetPageHref(sourceId, table ? { part, table } : { part });
  const text = search.trim();
  return text === "" ? href : `${href}${href.includes("?") ? "&" : "?"}${RECORDS_SEARCH_PARAM}=${encodeURIComponent(text)}`;
};

const LINK_RING = "rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Over the title: the way back to the Workspace this Dataset is part of. */
const Crumb = () => {
  // The saved Workspace's name when one is held (#212), the browser's otherwise.
  const name = useSceneSessionStore((s) => s.savedWorkspace?.name) ?? WORKSPACE_COPY.browserName;
  return (
    <Link
      to={ROUTES.workspace}
      data-dataset-crumb=""
      className={cn(LINK_RING, "-ml-1 inline-flex items-center gap-1 self-start px-1 text-sm text-muted-foreground hover:text-foreground")}
    >
      <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
      {name}
    </Link>
  );
};

/** Under the title: what read it and its counts, as its card on the overview says them, then its Capabilities. */
const Facts = ({ dataset }: { dataset: DatasetCardModel }) => (
  <div className="flex flex-col gap-2">
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {dataset.readBy ? (
        <>
          <ReadLine readBy={dataset.readBy} />
          <span aria-hidden="true" className="text-muted-foreground max-sm:hidden">
            ·
          </span>
        </>
      ) : null}
      <p data-counts="" className="font-mono text-caption text-muted-foreground max-sm:basis-full">
        {countWords(dataset).join(" · ")}
      </p>
    </div>
    {dataset.capabilities.length + dataset.tools.length > 0 ? (
      <CapabilityChips label={WORKSPACE_COPY.card.canDo} capabilities={dataset.capabilities} tools={dataset.tools} />
    ) : null}
  </div>
);

/**
 * "Switch Dataset": every Dataset in the Scene, this one checked, each opening on the same part
 * (Records for a live one asked for its Files), and the way back to the overview. A page's menu:
 * the Scene is parked behind it, so Escape closes it as it should.
 */
const SwitchDataset = ({
  current,
  part,
  datasets,
}: {
  current: string;
  part: DatasetPagePart;
  datasets: readonly DatasetChoice[];
}) => {
  const navigate = useNavigate();
  const [filter, setFilter] = useState("");
  const filtering = datasets.length > FILTER_ABOVE;
  const listed = filtering ? filterDatasets(datasets, filter) : datasets;
  const go = (sourceId: string) => {
    const other = datasets.find((dataset) => dataset.sourceId === sourceId);
    if (!other || sourceId === current) return;
    navigate(datasetPageHref(sourceId, { part: part === "files" && other.type === "Live" ? "records" : part }));
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" data-switch-dataset="" className="gap-1.5 max-sm:h-9">
          {COPY.switchDataset}
          <ChevronsUpDown aria-hidden="true" className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72" onCloseAutoFocus={() => setFilter("")}>
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{COPY.inScene}</DropdownMenuLabel>
        {filtering ? (
          <div className="px-2 pb-1.5">
            <input
              type="search"
              data-dataset-filter=""
              aria-label={FILTER_COPY.label}
              placeholder={FILTER_COPY.placeholder}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              // The menu's own type-ahead and arrow keys must not take what is typed here.
              onKeyDown={(event) => {
                if (event.key !== "Escape") event.stopPropagation();
              }}
              className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
        ) : null}
        <DropdownMenuRadioGroup value={current} onValueChange={go} className="max-h-72 overflow-y-auto">
          {listed.map((dataset) => (
            <DropdownMenuRadioItem key={dataset.sourceId} value={dataset.sourceId} className="gap-2">
              <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: dataset.tone }} />
              <span className="min-w-0 flex-1 truncate">{dataset.name}</span>
              <span className="font-mono text-xs text-muted-foreground">{dataset.nodes.toLocaleString("en-US")}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate(ROUTES.workspace)}>{COPY.overview}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

/** A Dataset that is not in the Scene: removed, or an address that names none (#203 ruling 15). */
const NotInWorkspace = ({ id }: { id: string }) => {
  const scenePath = useScenePath();
  // A way back to records that are gone ends here too: the trip is over.
  useEffect(() => endRecordsTrip(), []);
  // The id in the mono face, inside the sentence that names it.
  const [before, after] = COPY.notHere.heading.split("{id}");
  return (
    <Workbench title={COPY.notHere.title} description={COPY.notHere.description} above={<Crumb />} width="wide" backFocus={WORKSPACE_LINE}>
      <Card data-dataset-not-here="" className="p-6 text-sm">
        <h2 className="font-semibold leading-none tracking-tight">
          {before}
          <span className="font-mono text-sm font-normal">{id}</span>
          {after}
        </h2>
        <p className="mb-4 mt-1.5 max-w-xl text-muted-foreground">{COPY.notHere.body}</p>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link to={ROUTES.workspace}>{COPY.notHere.overview}</Link>
          </Button>
          <Button asChild variant="outline">
            <Link to={scenePath}>{COPY.notHere.scene}</Link>
          </Button>
        </div>
      </Card>
    </Workbench>
  );
};

/** The page of one Dataset in the Scene, on one of its parts. */
const DatasetPageBody = ({
  dataset,
  datasets,
  part,
}: {
  dataset: DatasetCardModel;
  datasets: readonly DatasetChoice[];
  part: DatasetPagePart;
}) => {
  const { sourceId } = dataset;
  const navigate = useNavigate();
  const view = useDatasetPageStore(datasetPageViewOf(sourceId));
  const titleRef = useRef<HTMLHeadingElement>(null);
  // Read as the page opens: reached by "Back to its records", focus goes back to the table.
  const [returning] = useState(() => isReturningTo(sourceId));
  useEffect(() => {
    endRecordsTrip();
    // The link that led here is gone (a card, the menu of another Dataset's page) or about to be out
    // of reach (the pane's "Open in full", in the Scene's layer, which is parked only after this
    // runs), so focus would fall to the document: it goes to the title, or back to the table it
    // left from. A person who put it somewhere on the page meanwhile keeps it.
    const onPage = document.activeElement?.closest("[data-page-layer]") != null;
    if (returning) focusOnceInReach(RECORDS_GRID, TITLE, { waitForScene: false });
    else if (!onPage) focusOnceInReach(TITLE, undefined, { waitForScene: false });
  }, [returning]);

  const parts = partsOf(dataset);
  const tone = (
    <span aria-hidden="true" className="h-4 w-4 shrink-0 translate-y-px rounded-[4px]" style={{ backgroundColor: dataset.tone }} />
  );

  return (
    <Workbench
      title={dataset.name}
      heading={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {tone}
          <span data-dataset-name="" className="min-w-0 break-words">
            {dataset.name}
          </span>
          <span className="flex items-center gap-1.5 font-sans">
            <TypeTag type={dataset.type} />
            {dataset.hidden ? <HiddenTag /> : null}
          </span>
        </span>
      }
      titleRef={titleRef}
      above={<Crumb />}
      meta={<Facts dataset={dataset} />}
      action={<SwitchDataset current={sourceId} part={part} datasets={datasets} />}
      width="full"
      backFocus={WORKSPACE_LINE}
    >
      <div data-dataset-page={sourceId} className="flex min-h-0 flex-1 flex-col">
        <Tabs
          value={part}
          // Each part is an address of its own: a tab goes there, and Back comes back.
          onValueChange={(next) => navigate(partHref(sourceId, next as DatasetPagePart, view))}
          activationMode="manual"
          className="flex min-h-0 flex-1 flex-col gap-5"
        >
          <TabsList
            aria-label={fillMessage(COPY.parts.label, { name: dataset.name })}
            className="h-auto w-full justify-start gap-1 rounded-none border-b border-border bg-transparent p-0"
          >
            {parts.map(({ part: id, label, count }) => (
              <TabsTrigger
                key={id}
                value={id}
                data-part={id}
                className="relative -mb-px h-10 gap-2 rounded-none rounded-t-md border-b-2 border-transparent px-3 text-sm font-normal text-muted-foreground shadow-none hover:text-foreground focus-visible:ring-offset-0 data-[state=active]:border-foreground data-[state=active]:bg-transparent data-[state=active]:font-medium data-[state=active]:text-foreground data-[state=active]:shadow-none max-sm:h-11"
              >
                {label}
                {count === undefined ? null : (
                  <span className="font-mono text-xs font-normal text-muted-foreground">{count.toLocaleString("en-US")}</span>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value="records" className="mt-0 flex min-h-0 flex-1 flex-col focus-visible:ring-offset-0">
            <RecordsPart dataset={dataset} />
          </TabsContent>
          {dataset.type === "Live" ? null : (
            <TabsContent value="files" className="mt-0 focus-visible:ring-offset-0">
              <FilesPart dataset={dataset} />
            </TabsContent>
          )}
          <TabsContent value="mapping" className="mt-0 focus-visible:ring-offset-0">
            <MappingPart dataset={dataset} />
          </TabsContent>
        </Tabs>
      </div>
    </Workbench>
  );
};

/**
 * A Dataset's page while a Scene is alive behind it (#205): the Dataset the address names, found
 * as the Workspace overview's own card says it, worked out for this Dataset alone, on the part the
 * address names. A Dataset that is not in the Scene gets "Not in this Workspace"; a part it does
 * not have (a live Dataset's Files, or a word that names none) goes to its Records.
 */
export const DatasetView = () => {
  const { id = "", part: segment } = useParams();
  // This Dataset's card alone is worked out in full (#219); the Switch menu gets light lines.
  const { card: dataset, choices } = useDatasetPage(id);
  if (!dataset) return <NotInWorkspace id={id} />;
  const part = datasetPagePart(segment);
  if (part === null || (part === "files" && dataset.type === "Live")) {
    return <Navigate replace to={datasetPageHref(id, { part: "records" })} />;
  }
  // One page per Dataset: another Dataset's page starts afresh, with focus on its title.
  return <DatasetPageBody key={id} dataset={dataset} datasets={choices} part={part} />;
};
