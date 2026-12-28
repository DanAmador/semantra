import type { RelationCharacter } from "@semantra/core";
import { Info } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";

import { queriesFetching } from "./datasetPageModel";
import { datasetPageViewOf, rememberRecordsView, setMarkedRow, useDatasetPageStore } from "./datasetPageStore";
import { useFillToBottom } from "./useFillToBottom";

import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { fillMessage, fillPlural } from "@/features/datasets/drawer/datasetsCopy";
import { MeaningMark } from "@/features/datasets/library/MeaningLegend";
import { useDatasetRecords } from "@/features/datasets/records/datasetRecords";
import {
  DatasetRecordsTable,
  useTablesOf,
  type DatasetRecordsTableProps,
} from "@/features/datasets/records/DatasetRecordsTable";
import type { TableSummary } from "@/features/datasets/records/recordsModel";
import { RECORDS_SEARCH_PARAM } from "@/features/datasets/records/recordsPage";
import { isTripCurrent, settleRecordsTrip, startRecordsTrip } from "@/features/datasets/records/recordsTrip";
import { showRowInScene } from "@/features/datasets/records/showInScene";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { RECORDS_TRIP_NOTICE } from "@/features/shell/brand/RecordsTripNotice";
import { focusOnceInReach } from "@/features/shell/workbench/focusInScene";
import { useScenePath } from "@/features/shell/workbench/sceneBehind";
import { datasetPageHref, datasetPagePart, datasetPageTable } from "@/features/workspace-pages/datasetPage";
import { DATASET_PAGE_COPY } from "@/features/workspace-pages/datasetPageCopy";
import type { DatasetCardModel } from "@/features/workspace-pages/overview/overviewModel";
import { whenSceneShows } from "@/features/workspace-pages/overview/sceneReturn";
import { requestAnimationFrame } from "@/shared/lib/timers";
import { cn } from "@/shared/lib/utils";

const COPY = DATASET_PAGE_COPY.records;
const SUBHEAD = "font-mono text-2xs uppercase tracking-[0.08em] text-muted-foreground";

const tableKeyOf = (table: Pick<TableSummary, "type" | "key">): string => `${table.type}:${table.key}`;

const nextFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));

/** The Records never shrink under this, in px (26rem): a short window scrolls the page instead. */
const MIN_HEIGHT = 416;
/** What is left under them to the window's bottom, in px. */
const BOTTOM_GAP = 24;

/** A relation's meaning, as its Dataset's Blueprint has it; a relation it does not list links. */
const meaningIn = (dataset: DatasetCardModel, key: string): RelationCharacter =>
  dataset.blueprint.relations.find((relation) => relation.key === key)?.meaning ?? "unknown";

/** One kind or relation in the rail or the chip row: a link to its table, marked while it shows. */
const TableLink = ({
  dataset,
  table,
  on,
  layout,
}: {
  dataset: DatasetCardModel;
  table: TableSummary;
  on: boolean;
  layout: "rail" | "chips";
}) => (
  <Link
    to={datasetPageHref(dataset.sourceId, { part: "records", table: { type: table.type, key: table.key } })}
    aria-current={on ? "true" : undefined}
    data-table={tableKeyOf(table)}
    className={cn(
      "items-center gap-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      layout === "rail"
        ? cn(
            "flex w-full rounded-lg px-2.5 py-1.5 text-sm",
            on
              ? "bg-card font-medium text-foreground shadow-[inset_0_0_0_1px_hsl(var(--border))]"
              : "text-foreground/80 hover:bg-accent hover:text-foreground",
          )
        : cn(
            "inline-flex h-9 shrink-0 rounded-full border px-3 text-caption",
            on ? "border-foreground bg-primary text-primary-foreground" : "border-border bg-card text-foreground hover:border-foreground/40",
          ),
    )}
  >
    {table.type === "relation" ? (
      <MeaningMark meaning={meaningIn(dataset, table.key)} className={cn(layout === "chips" && on && "text-primary-foreground")} />
    ) : layout === "rail" ? (
      <span aria-hidden="true" className="inline-flex w-[26px] justify-center">
        <span className="h-2.5 w-2.5 rounded-full border-[1.5px] border-foreground/50" />
      </span>
    ) : null}
    <span className="min-w-0 flex-1 truncate">{table.name}</span>
    <span className={cn("shrink-0 font-mono text-xs", layout === "chips" && on ? "text-primary-foreground/75" : "text-muted-foreground")}>
      {table.count.toLocaleString("en-US")}
    </span>
  </Link>
);

/**
 * The Dataset's kinds, then its relations, each with its count: a rail beside the table on a wide
 * screen, a row of chips over it on a narrow one. Each is a link, since each table has its own
 * address; the one on show is marked `aria-current`.
 */
const Tables = ({
  dataset,
  kinds,
  relations,
  shown,
  layout,
  className,
}: {
  dataset: DatasetCardModel;
  kinds: readonly TableSummary[];
  relations: readonly TableSummary[];
  shown: TableSummary | null;
  layout: "rail" | "chips";
  className?: string;
}) => {
  const groups = [
    { title: COPY.kinds, tables: kinds },
    { title: COPY.relations, tables: relations },
  ].filter((group) => group.tables.length > 0);
  return (
    <nav aria-label={COPY.rail} data-records-rail={layout} className={cn("flex flex-col", layout === "rail" ? "gap-4" : "gap-2", className)}>
      {groups.map((group) => (
        <div key={group.title} className={layout === "rail" ? "flex flex-col gap-0.5" : "flex items-center gap-2.5"}>
          <h2 className={cn(SUBHEAD, layout === "rail" ? "mb-1 px-2.5" : "w-[4.5rem] shrink-0")}>{group.title}</h2>
          <ul
            className={
              layout === "rail"
                ? "flex flex-col gap-0.5"
                : "-mx-1 flex min-w-0 flex-1 gap-1.5 overflow-x-auto px-1 py-0.5 [scrollbar-width:none]"
            }
          >
            {group.tables.map((table) => (
              <li key={tableKeyOf(table)} className={layout === "chips" ? "shrink-0" : undefined}>
                <TableLink dataset={dataset} table={table} on={shown !== null && tableKeyOf(shown) === tableKeyOf(table)} layout={layout} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
};

/** A live Dataset's table holds what was fetched so far: said once, over it. */
const LiveNote = ({ dataset }: { dataset: DatasetCardModel }) => {
  const queries = useNamedQueryStore((state) => state.queries);
  const count = queriesFetching(queries, dataset.sourceId).length;
  return (
    <p
      data-live-note=""
      className="flex items-start gap-2 rounded-lg border border-dashed border-input px-3 py-2 text-caption leading-snug text-muted-foreground"
    >
      <Info aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>
        {fillMessage(COPY.liveNote, {
          nodes: fillPlural(COPY.nodes, dataset.counts.nodes),
          links: fillPlural(COPY.links, dataset.counts.links),
          queries: fillPlural(COPY.queries, count),
          name: dataset.name,
        })}
      </span>
    </p>
  );
};

/**
 * The search box's text, and the address it writes (#205). The text is the box's own while
 * the person types, and each change replaces the address's `q`. It is never read back from the
 * address meanwhile: the app's router commits a navigation in a transition (`v7_startTransition`),
 * and a box fed from the address shows its old text until then, so a key typed meanwhile is lost and
 * the caret jumps to the end. The address's `q` is taken only when it changes from outside: Back,
 * a link, "Open in full", another table.
 */
const useAddressSearch = (): [string, (next: string) => void] => {
  const [params, setParams] = useSearchParams();
  const address = params.get(RECORDS_SEARCH_PARAM) ?? "";
  const [text, setText] = useState(address);
  // What the box wrote that the address has not shown yet, oldest first. A navigation that lands
  // on one of them is the box's own; one that lands elsewhere came from outside.
  const written = useRef<string[]>([]);
  useEffect(() => {
    const at = written.current.indexOf(address);
    if (at >= 0) {
      written.current.splice(0, at + 1);
      return;
    }
    written.current = [];
    setText(address);
  }, [address]);
  // Once the address says what the box says, nothing is on its way.
  useEffect(() => {
    if (address === text) written.current = [];
  });
  const change = (next: string) => {
    setText(next);
    written.current.push(next);
    // Typing is not a place to come back to: the search replaces the address it is on.
    setParams(
      (current) => {
        const kept = new URLSearchParams(current);
        if (next === "") kept.delete(RECORDS_SEARCH_PARAM);
        else kept.set(RECORDS_SEARCH_PARAM, next);
        return kept;
      },
      { replace: true },
    );
  };
  return [text, change];
};

/**
 * A Dataset's Records (#205): its tables in a rail, and the records table of the pane (#202) at
 * full size, filling the height it is given. The table and the search are the address's
 * (`?kind=`, `?relation=`, `?q=`), so "Open in full" on the pane lands on the same view and a
 * search is kept through a reload; the marked row is the page's own (`datasetPageStore`).
 *
 * One click on a row marks it and offers "Show in the Scene"; Enter, a double click or that
 * button goes. The page gives way to the Scene, which selects and frames the row as its own
 * gestures do (`showRowInScene`), and the Scene's notice slot then
 * offers "Back to its records", back here with the row still marked. A row the Scene cannot show
 * (hidden by a Query, not there) stays here and the table says why.
 */
export const RecordsPart = ({ dataset }: { dataset: DatasetCardModel }) => {
  const { sourceId } = dataset;
  const boxRef = useRef<HTMLDivElement>(null);
  const height = useFillToBottom(boxRef, { min: MIN_HEIGHT, gap: BOTTOM_GAP });
  const [params] = useSearchParams();
  const [search, setSearch] = useAddressSearch();
  const location = useLocation();
  const navigate = useNavigate();
  const scenePath = useScenePath();
  const asked = datasetPageTable(params);
  // Read once, for the rail and the table both.
  const records = useDatasetRecords(sourceId);
  const { kinds, relations, shown } = useTablesOf(records, asked);
  const marked = useDatasetPageStore(datasetPageViewOf(sourceId)).marked;
  const shownKey = shown ? tableKeyOf(shown) : "";
  const markedId = marked?.table === shownKey ? marked.id : null;

  // What the Records tab leads back to. Only while the address is Records': leaving for Files,
  // the part is drawn once more under the new address before it goes, with no table and no search.
  const onRecords = datasetPagePart(useParams().part) === "records";
  const askedType = asked?.type;
  const askedKey = asked?.key;
  useEffect(() => {
    if (!onRecords) return;
    rememberRecordsView(sourceId, askedType === undefined || askedKey === undefined ? null : { type: askedType, key: askedKey }, search);
  }, [onRecords, sourceId, askedType, askedKey, search]);

  // The address to come back to: the table's, with the search as the box has it now (its own
  // write to the address may still be on its way).
  const backTo = () => {
    const kept = new URLSearchParams(location.search);
    if (search.trim() === "") kept.delete(RECORDS_SEARCH_PARAM);
    else kept.set(RECORDS_SEARCH_PARAM, search);
    const query = kept.toString();
    return query === "" ? location.pathname : `${location.pathname}?${query}`;
  };

  const onShow: NonNullable<DatasetRecordsTableProps["onShow"]> = (row, table, show, status) => {
    // What the Scene cannot show stays here, where the table says why.
    if (status.kind === "hiddenBy" || status.kind === "absent") {
      void show();
      return;
    }
    const trip = startRecordsTrip({ sourceId, backTo: backTo(), row, table: table.name, dataset: dataset.name });
    // Gone meanwhile: the person went back to the page, or elsewhere, before the row was shown.
    const abandoned = () => !isTripCurrent(trip) || !useSceneSessionStore.getState().sceneVisible;
    navigate(scenePath);
    whenSceneShows(() => {
      // Focus on the notice's way back: the row pressed is out of reach now.
      focusOnceInReach(RECORDS_TRIP_NOTICE);
      // The Scene measures its free area again once it shows: frame after that. The page's table
      // is gone by now, so the row is shown here, as the table's own `show` would show it.
      void nextFrame()
        .then(nextFrame)
        .then(() => showRowInScene(row, sourceId, { abandoned }))
        .then((outcome) => settleRecordsTrip(trip, outcome));
    });
  };

  const title = shown ? (
    <h2 data-table-title="" className="mr-2 flex min-w-0 items-center gap-2 font-serif text-2xl font-normal leading-tight">
      <span className="truncate">{shown.name}</span>
      {shown.type === "relation" ? <MeaningMark meaning={meaningIn(dataset, shown.key)} /> : null}
    </h2>
  ) : undefined;

  return (
    <div
      ref={boxRef}
      data-records-part=""
      // From where it starts to the window's bottom: the table fills the height the page leaves it.
      style={height === null ? undefined : { height }}
      className="flex min-h-[26rem] flex-col gap-4 lg:grid lg:grid-cols-[14rem_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] lg:gap-x-6"
    >
      <Tables dataset={dataset} kinds={kinds} relations={relations} shown={shown} layout="rail" className="max-lg:hidden lg:min-h-0 lg:overflow-y-auto" />
      <Tables dataset={dataset} kinds={kinds} relations={relations} shown={shown} layout="chips" className="lg:hidden" />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        {dataset.type === "Live" ? <LiveNote dataset={dataset} /> : null}
        <DatasetRecordsTable
          sourceId={sourceId}
          records={records}
          table={shown}
          variant="full"
          search={search}
          onSearchChange={setSearch}
          markedId={markedId}
          onMarkedChange={(id) => setMarkedRow(sourceId, shownKey, id)}
          onShow={onShow}
          lead={title}
          className="min-h-0 flex-1"
        />
      </div>
    </div>
  );
};
