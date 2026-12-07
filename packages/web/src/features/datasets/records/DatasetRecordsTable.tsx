import { useMemo, useState, type ReactNode } from "react";

import { useDatasetRecords } from "./datasetRecords";
import { ColumnsMenu, RecordsSearch } from "./RecordsControls";
import { RECORDS_COPY } from "./recordsCopy";
import { RecordsGrid } from "./RecordsGrid";
import {
  datasetTables,
  defaultColumns,
  fieldCount,
  nextSort,
  recordsTableFor,
  rowSearch,
  sortRows,
  tableToShow,
  type DatasetRecords,
  type DatasetTables,
  type RecordRow,
  type RecordsSort,
  type RecordsTable,
  type TableRef,
  type TableSummary,
} from "./recordsModel";
import { rowSceneStatus, showRowInScene, useRowSceneStatus, type RowSceneStatus, type ShowOutcome } from "./showInScene";

import { fillMessage, fillPlural } from "@/features/datasets/drawer/datasetsCopy";
import { cn } from "@/shared/lib/utils";

/** How many columns each size of the table opens with, what a row is called by included. */
const RECORDS_COLUMNS = { compact: 4, full: 11 } as const;
/** How many rows tall the compact table is when it has room; it scrolls inside for the rest. */
const COMPACT_ROWS = 12;

export type RecordsVariant = keyof typeof RECORDS_COLUMNS;

/** A Dataset's tables with their counts, from its nodes and links: what a picker lists, and the one a view opens on. */
export const useTablesOf = (
  records: DatasetRecords,
  asked: TableRef | null,
): DatasetTables & { shown: TableSummary | null } => {
  const tables = useMemo(() => datasetTables(records), [records]);
  const type = asked?.type;
  const key = asked?.key;
  return useMemo(
    () => ({ ...tables, shown: tableToShow(tables, type === undefined || key === undefined ? null : { type, key }) }),
    [tables, type, key],
  );
};

/** A Dataset's tables with their counts, live, read from the Dataset by its source id. */
export const useDatasetTables = (sourceId: string, asked: TableRef | null): DatasetTables & { shown: TableSummary | null } =>
  useTablesOf(useDatasetRecords(sourceId), asked);

/** "59 nodes", "28 of 59 nodes", "29 links so far". */
const rowsWords = (table: RecordsTable, found: number): string => {
  const counted = fillPlural(table.type === "kind" ? RECORDS_COPY.nodes : RECORDS_COPY.links, table.count);
  const all = table.soFar ? fillMessage(RECORDS_COPY.soFar, { count: counted }) : counted;
  return found === table.count ? all : fillMessage(RECORDS_COPY.found, { count: found.toLocaleString("en-US"), all });
};

export interface DatasetRecordsTableProps {
  /** The Dataset, by its source id. */
  sourceId: string;
  /**
   * Its nodes and links, when whoever mounts the table reads them already (the pane, for its
   * picker): they are then read once. Left out, the table reads them itself (`useDatasetRecords`).
   */
  records?: DatasetRecords;
  /** A kind's nodes or a relation's links. One the Dataset does not have, or none, shows its first kind. */
  table: TableRef | null;
  /** `compact` for the drawer's pane: 12 rows tall and 4 columns. `full` fills its box and has the Columns menu. */
  variant: RecordsVariant;
  /** The search text, held by whoever mounts the table: the pane keeps it, a page reads it from its address. */
  search: string;
  onSearchChange: (search: string) => void;
  /** At the start of the row of controls: the pane's picker, a page's title. */
  lead?: ReactNode;
  /**
   * The marked row, by id, when whoever mounts the table keeps it (the pane, across its tabs; a
   * page that comes back to the row it left from). Left out, the table keeps it itself.
   */
  markedId?: string | null;
  onMarkedChange?: (rowId: string | null) => void;
  /**
   * "Show in the Scene", when it is more than selecting and framing here: a page first goes to
   * the Scene, a phone's pane first lowers its sheet. `show` does the rest (`showRowInScene`: opens
   * a folded Group or a hidden Dataset, selects and frames) and says why when it cannot; `status`
   * is what the Scene can do with the row now. Left out, `show` runs at once.
   */
  onShow?: (row: RecordRow, table: TableSummary, show: () => Promise<ShowOutcome>, status: RowSceneStatus) => void;
  /**
   * On the column that holds the controls, the table and its summary. `contents` hands them to the
   * box around them, so a box that also holds other things shrinks only the table.
   */
  className?: string;
}

/**
 * One Dataset's table of a kind's nodes or a relation's links (#202), with its search box, its
 * sort and, at full size, its Columns menu. The drawer's pane mounts it small; a Dataset's page
 * (#205) mounts the same at full size. Read only.
 */
export const DatasetRecordsTable = ({
  sourceId,
  records: given,
  table: asked,
  variant,
  search,
  onSearchChange,
  lead,
  markedId,
  onMarkedChange,
  onShow,
  className,
}: DatasetRecordsTableProps) => {
  const own = useDatasetRecords(sourceId, { enabled: given === undefined });
  const records = given ?? own;
  const { shown: summary } = useTablesOf(records, asked);
  const table = useMemo(() => (summary ? recordsTableFor(records, summary) : null), [records, summary]);
  const tableKey = table ? `${table.type}:${table.key}` : "";
  const compact = variant === "compact";

  // What a person picked for one table is that table's: another table opens as it does by itself.
  const [pickedColumns, setPickedColumns] = useState<{ table: string; ids: string[] } | null>(null);
  const [pickedSort, setPickedSort] = useState<{ table: string; sort: RecordsSort | null } | null>(null);
  const [ownMarked, setOwnMarked] = useState<{ table: string; id: string | null } | null>(null);
  const [notice, setNotice] = useState<{ table: string; text: string } | null>(null);

  const defaults = useMemo(() => (table ? defaultColumns(table, RECORDS_COLUMNS[variant]) : []), [table, variant]);
  const shownIds = pickedColumns?.table === tableKey ? pickedColumns.ids : defaults;
  const columns = useMemo(() => {
    const shown = new Set(shownIds);
    // What a row is called by is always shown.
    return table ? table.columns.filter((column, index) => index === 0 || shown.has(column.id)) : [];
  }, [table, shownIds]);
  const hiddenColumns = useMemo(() => (table ? table.columns.filter((column) => !columns.includes(column)) : []), [table, columns]);
  const sort = pickedSort?.table === tableKey ? pickedSort.sort : null;
  const sortColumn = sort ? columns.find((column) => column.id === sort.column) : undefined;

  // Every field is searched, shown or not, so the small table and the page find the same rows.
  const searchRows = useMemo(() => rowSearch(table?.rows ?? [], table?.columns ?? []), [table]);
  const found = useMemo(() => searchRows(search), [searchRows, search]);
  const rows = useMemo(
    () => (sort && sortColumn ? sortRows(found, sortColumn, sort.direction) : found),
    [found, sort, sortColumn],
  );

  const marked = markedId !== undefined ? markedId : ownMarked?.table === tableKey ? ownMarked.id : null;
  const markedRow = useMemo(() => (marked === null ? undefined : table?.rows.find((row) => row.id === marked)), [marked, table]);
  const markedStatus = useRowSceneStatus(markedRow, sourceId);

  if (!table) {
    return (
      <p data-records-empty="" className={cn("text-caption leading-snug text-muted-foreground", className)}>
        {RECORDS_COPY.empty}
      </p>
    );
  }

  const mark = (row: RecordRow | null) => {
    setOwnMarked({ table: tableKey, id: row?.id ?? null });
    setNotice(null);
    onMarkedChange?.(row?.id ?? null);
  };
  const show = (row: RecordRow) => {
    const run = async (): Promise<ShowOutcome> => {
      const outcome = await showRowInScene(row, sourceId);
      // Nothing the person pressed goes by without a word: what could not be shown says why.
      setNotice(outcome.shown ? null : { table: tableKey, text: outcome.why });
      return outcome;
    };
    if (onShow) onShow(row, table, run, rowSceneStatus(row, sourceId));
    else void run();
  };
  const matchedElsewhere = (row: RecordRow): string | null => {
    if (searchRows.columnMatching(row, columns, search)) return null;
    const column = searchRows.columnMatching(row, hiddenColumns, search);
    return column ? fillMessage(RECORDS_COPY.matchesIn, { field: column.label }) : null;
  };

  const words = rowsWords(table, found.length);
  return (
    <div data-records-table={tableKey} className={cn("flex min-h-0 flex-col gap-2.5", className)}>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {lead}
        <RecordsSearch
          value={search}
          onChange={onSearchChange}
          tableName={table.name}
          // On a page, the box keeps to the right of the title, at a search box's width.
          className={cn("min-w-[8rem] flex-1", !compact && "sm:ml-auto sm:max-w-xs")}
        />
        {compact ? null : (
          <ColumnsMenu
            columns={table.columns}
            shown={columns.map((column) => column.id)}
            defaults={defaults}
            onChange={(ids) => setPickedColumns({ table: tableKey, ids })}
          />
        )}
      </div>
      <RecordsGrid
        label={fillMessage(RECORDS_COPY.tableLabel, { name: table.name, count: words })}
        name={table.name}
        columns={columns}
        rows={rows}
        tableRows={table.rows}
        viewKey={`${tableKey}|${search.trim()}|${sort ? `${sort.column}:${sort.direction}` : ""}`}
        search={search}
        matchedElsewhere={matchedElsewhere}
        sort={sort}
        onSort={(columnId) => setPickedSort({ table: tableKey, sort: nextSort(sort, columnId) })}
        markedId={marked}
        onMark={mark}
        markedStatus={markedStatus}
        onShow={show}
        compact={compact}
        visibleRows={compact ? COMPACT_ROWS : undefined}
      />
      {notice?.table === tableKey ? (
        <p role="status" data-records-notice="" className="shrink-0 text-caption leading-snug text-signal">
          {notice.text}
        </p>
      ) : null}
      <p data-records-summary="" className="shrink-0 text-caption leading-snug text-muted-foreground">
        {fillMessage(RECORDS_COPY.summary, {
          rows: words,
          fields: fillPlural(RECORDS_COPY.fields, fieldCount(table.columns), { shown: fieldCount(columns) }),
        })}
        {compact ? null : ` ${RECORDS_COPY.hint}`}
      </p>
    </div>
  );
};
