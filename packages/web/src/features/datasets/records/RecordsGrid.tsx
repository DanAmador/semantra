import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, ChevronsUpDown, Crosshair } from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { RECORDS_COPY } from "./recordsCopy";
import { cellText, cellValue, foldForSearch, type RecordColumn, type RecordRow, type RecordsSort } from "./recordsModel";
import type { RowSceneStatus } from "./showInScene";

import { fillMessage } from "@/features/datasets/drawer/datasetsCopy";
import { cn } from "@/shared/lib/utils";

/**
 * The table of a kind's nodes or a relation's links (#202): rows are nodes or links, columns are
 * fields. Only the rows in view are in the page (`@tanstack/react-virtual`), the header stays on
 * top and the first column, what a row is called by, stays on the left. A header sorts.
 *
 * One click marks a row: the marked row shows its values whole, and under its name what the Scene
 * can do with it ("Show in the Scene", or why not). Enter or a double click goes. The table is one
 * stop for Tab: inside it the arrow keys move through the rows (and along the headers, above the
 * first row), so it is a `grid` whose active row is named by `aria-activedescendant` and is never
 * lost when the rows under it are swapped while scrolling. The keyboard's row and the mark are held
 * by the row's id, so rows that move (a sort, a fetch) never hand them to another node. Read only.
 */

/** Every row but the marked one is one line: 36 px keeps a row a touch target on a phone. */
const ROW_HEIGHT = { compact: 36, full: 40 } as const;
/** The table is never shorter than this many rows, however little room its box has. */
const MIN_ROWS = 5;
/** Rows kept ready above and below the ones in view. */
const OVERSCAN = 8;
/** The left and right arrow keys scroll the table sideways by this much, in px. */
const SIDE_STEP = 120;

/** About how wide a character is in the table's two faces, in px. */
const SANS_CHAR = 6.6;
const MONO_CHAR = 7.2;
const CELL_PADDING = 22;
/** The pinned first column is at most this share of the table's own width, and never under this many px. */
const PINNED_MAX_SHARE = 0.45;
const PINNED_MIN_WIDTH = 112;
/** How many rows a column's width is read from. */
const WIDTH_SAMPLE = 60;

/** A field's key is the file's word, in the mono face; a name, an end or a place is the app's. */
const isFileWord = (column: RecordColumn): boolean => column.role === "field" && !column.place;

/**
 * Each column's width, in px, from its header and the first rows' text: widths are fixed up front,
 * so nothing moves as other rows scroll into view. A longer text is cut in its cell, and carries
 * its whole text as a native hint (measured, `Row`) and whole in the marked row.
 */
const columnWidths = (
  columns: readonly RecordColumn[],
  rows: readonly RecordRow[],
  compact: boolean,
): number[] => {
  const sample = rows.slice(0, WIDTH_SAMPLE);
  return columns.map((column, index) => {
    const mono = isFileWord(column);
    let longest = 0;
    for (const row of sample) longest = Math.max(longest, cellText(cellValue(row, column)).length);
    const header = column.label.length * (mono ? MONO_CHAR : SANS_CHAR) + 18;
    const body = longest * (column.numeric ? MONO_CHAR : SANS_CHAR);
    const named = index === 0 || column.role === "to";
    const [min, max] = compact ? (named ? [132, 184] : [72, 152]) : named ? [168, 320] : [84, 300];
    return Math.round(Math.min(max, Math.max(min, Math.max(header, body) + CELL_PADDING)));
  });
};

/**
 * Marks the search text where a cell shows it, matched as the search matches (no case, no
 * accents). Where folding changes a text's length the positions would not line up, and nothing is
 * marked.
 */
const Hit = ({ text, needle }: { text: string; needle: string }): ReactNode => {
  if (!needle) return text;
  const folded = foldForSearch(text);
  if (folded.length !== text.length) return text;
  const at = folded.indexOf(needle);
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded-sm bg-ring/20 text-inherit">{text.slice(at, at + needle.length)}</mark>
      {text.slice(at + needle.length)}
    </>
  );
};

const CELL = "flex min-w-0 shrink-0 px-2.5";
/** A pinned cell covers what scrolls under it, in the row's own colour. */
const PINNED = "sticky left-0 z-10 bg-inherit shadow-[1px_0_0_hsl(var(--border))]";
const MARKED_TINT = "bg-[color-mix(in_srgb,hsl(var(--ring))_10%,hsl(var(--card)))]";

/** What a marked row is called for a reader: a node by its name, a link by both its ends. */
const rowWords = (row: RecordRow, node: string, link: string): string =>
  row.ends ? fillMessage(link, { from: row.ends.from.name, to: row.ends.to.name }) : fillMessage(node, { name: row.name });

interface RowProps {
  id: string;
  row: RecordRow;
  index: number;
  /** Where it starts under the header, in px. */
  start: number;
  /** Every row's height but the marked one's, which grows to its values. */
  height: number;
  columns: readonly RecordColumn[];
  widths: readonly number[];
  /** The search, folded as it matches. */
  needle: string;
  marked: boolean;
  active: boolean;
  /** "matches in owner": the search found the row only in a field the table does not show. */
  note: string | null;
  /** Under the marked row's name: what the Scene can do with it. */
  offer: ReactNode;
  measure: (element: HTMLElement | null) => void;
  onMark: (row: RecordRow) => void;
  onShow: (row: RecordRow) => void;
}

const Row = memo(
  ({ id, row, index, start, height, columns, widths, needle, marked, active, note, offer, measure, onMark, onShow }: RowProps) => {
    const ref = useRef<HTMLDivElement | null>(null);
    // A value cut by its column carries its whole text as a native hint. The cut is measured, not
    // guessed: widths come from the first rows, and a wide glyph takes more room than a narrow one.
    // Readers have the whole text anyway: the cut is the style's, the text is all there.
    useLayoutEffect(() => {
      for (const text of ref.current?.querySelectorAll<HTMLElement>("[data-cell-text]") ?? []) {
        if (!marked && text.scrollWidth > text.clientWidth) text.title = text.textContent ?? "";
        else text.removeAttribute("title");
      }
    });
    return (
      // The grid holds the focus and takes the keys for its rows (Space marks, Enter goes): a row that
      // took focus itself would lose it when it scrolls out of the page.
      // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- the grid around it has the focus and the keys
      <div
        ref={(element) => {
          ref.current = element;
          measure(element);
        }}
        id={id}
        role="row"
        aria-rowindex={index + 2}
        aria-selected={marked}
        data-index={index}
        data-row={row.id}
        data-active={active ? "true" : undefined}
        onClick={() => onMark(row)}
        onDoubleClick={() => onShow(row)}
        style={{ transform: `translateY(${start}px)`, ...(marked ? { minHeight: height } : { height }) }}
        className={cn(
          "absolute left-0 top-0 flex w-full cursor-default border-b border-border/70 text-caption text-foreground/90",
          marked ? MARKED_TINT : "bg-card hover:bg-accent",
        )}
      >
        {columns.map((column, position) => {
          const value = cellValue(row, column);
          const text = cellText(value);
          const last = position === columns.length - 1;
          const first = position === 0;
          return (
            <div
              key={column.id}
              role={first ? "rowheader" : "gridcell"}
              style={{ width: widths[position], flexGrow: last ? 1 : 0 }}
              className={cn(
                CELL,
                // The first cell stacks its name over a note or the offer; the others hold one value.
                first ? cn("flex-col items-stretch", marked ? "justify-start py-2" : "justify-center") : marked ? "items-start py-2" : "items-center",
                first && PINNED,
                first && "font-medium text-foreground",
                first && marked && "shadow-[inset_2px_0_0_hsl(var(--ring)),1px_0_0_hsl(var(--border))]",
                !first && column.numeric && "justify-end",
              )}
            >
              <span
                data-cell-text=""
                className={cn(
                  "min-w-0 max-w-full",
                  marked ? "whitespace-normal break-words" : "truncate",
                  // Numbers, lists and objects are data literals: the mono face.
                  (column.numeric || typeof value === "object") && "font-mono text-xs tabular-nums",
                )}
              >
                <Hit text={text} needle={needle} />
              </span>
              {first && note ? (
                <span className="max-w-full truncate text-xs font-normal leading-3 text-muted-foreground">{note}</span>
              ) : null}
              {first && marked ? offer : null}
            </div>
          );
        })}
      </div>
    );
  },
);
Row.displayName = "RecordsGridRow";

export interface RecordsGridProps {
  /** The table, as a reader hears it: "Part, 59 nodes". */
  label: string;
  /** The table's name, for the line that says nothing matches. */
  name: string;
  /** The columns shown, in order; the first is what a row is called by, and stays on the left. */
  columns: readonly RecordColumn[];
  /** The rows to show: searched and sorted already. */
  rows: readonly RecordRow[];
  /** The table's rows in its own order: column widths are read from its first ones, whatever is searched or sorted. */
  tableRows: readonly RecordRow[];
  /** Changes when the view does (another table, a search, a sort): the table then starts from its top, or its marked row. */
  viewKey: string;
  /** The search, to mark where a cell shows it and to say what nothing matched. */
  search: string;
  /** The field a row matched the search in, when no shown cell holds it: "matches in owner". */
  matchedElsewhere: (row: RecordRow) => string | null;
  sort: RecordsSort | null;
  onSort: (columnId: string) => void;
  /** The marked row, by id. */
  markedId: string | null;
  onMark: (row: RecordRow | null) => void;
  /** What the Scene can do with the marked row, read as the Scene changes. */
  markedStatus: RowSceneStatus | null;
  /** Enter, a double click, or the marked row's button: show it in the Scene. */
  onShow: (row: RecordRow) => void;
  /** Small, for the drawer's pane. */
  compact?: boolean;
  /**
   * How many rows tall the table is when it has room (the pane's 12); it shrinks in a shorter box
   * and scrolls inside. Left out, it fills the height its box gives it.
   */
  visibleRows?: number;
  className?: string;
}

const OFFER_BUTTON =
  "mt-1.5 inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-md border border-input bg-card px-2 py-1 text-left text-caption font-medium leading-tight text-foreground shadow-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const OFFER_NOTE = "mt-1 block text-xs font-normal leading-snug text-muted-foreground";

/** Under the marked row's name: "Show in the Scene", with what it will open first; or why it cannot. */
const Offer = ({ row, status, onShow }: { row: RecordRow; status: RowSceneStatus | null; onShow: (row: RecordRow) => void }) => {
  const button = (label: string, name: string) => (
    <button
      type="button"
      tabIndex={-1}
      data-show-in-scene=""
      aria-label={name}
      onClick={(event) => {
        event.stopPropagation();
        onShow(row);
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      className={OFFER_BUTTON}
    >
      <Crosshair aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-signal" />
      {label}
    </button>
  );
  const showName = rowWords(row, RECORDS_COPY.showNode, RECORDS_COPY.showLink);
  switch (status?.kind) {
    case "shown":
      return button(RECORDS_COPY.show, showName);
    case "folded": {
      const group = status.groups.length === 1 ? status.groups[0].group : null;
      return (
        <span data-offer="folded" className="block">
          {button(RECORDS_COPY.show, showName)}
          <span className={OFFER_NOTE}>{group ? fillMessage(RECORDS_COPY.opensGroup, { group }) : RECORDS_COPY.opensItsGroup}</span>
        </span>
      );
    }
    case "datasetHidden":
      return (
        <span data-offer="dataset-hidden" className="block">
          <span className={OFFER_NOTE}>{RECORDS_COPY.datasetHidden}</span>
          {button(RECORDS_COPY.showDataset, fillMessage(RECORDS_COPY.showDatasetFor, { name: row.name }))}
        </span>
      );
    case "notDrawn":
      return (
        <span data-offer="not-drawn" className="block">
          <span className={OFFER_NOTE}>{RECORDS_COPY.notDrawn}</span>
          {button(RECORDS_COPY.bringIn, fillMessage(RECORDS_COPY.bringInNode, { name: row.name }))}
        </span>
      );
    case "hiddenBy":
      return (
        <span data-not-in-scene="" className={OFFER_NOTE}>
          {fillMessage(RECORDS_COPY.hiddenBy, { query: status.query })}
        </span>
      );
    default:
      return (
        <span data-not-in-scene="" className={OFFER_NOTE}>
          {RECORDS_COPY.notInScene}
        </span>
      );
  }
};

/** Where the keyboard is: a row, by id, or (`header`) a header, by column. */
interface Active {
  header: boolean;
  rowId: string | null;
  column: number;
}

export const RecordsGrid = ({
  label,
  name,
  columns,
  rows,
  tableRows,
  viewKey,
  search,
  matchedElsewhere,
  sort,
  onSort,
  markedId,
  onMark,
  markedStatus,
  onShow,
  compact = false,
  visibleRows,
  className,
}: RecordsGridProps) => {
  const gridId = useId();
  const keysId = useId();
  const scrollRef = useRef<HTMLDivElement>(null);
  const rowHeight = compact ? ROW_HEIGHT.compact : ROW_HEIGHT.full;
  const needle = foldForSearch(search.trim());

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    // Measured by the row's id, so a marked row's height stays with it wherever it sorts.
    getItemKey: (index) => rows[index]?.id ?? index,
    // Every row is one line but the marked one, whose values wrap. A box with no layout (a test)
    // measures 0: the row is then its line.
    measureElement: (element) => element.getBoundingClientRect().height || rowHeight,
    // The header is inside what scrolls, above the rows, and a row brought into view must clear it.
    scrollMargin: rowHeight,
    scrollPaddingStart: rowHeight,
    scrollToFn: (offset, { adjustments = 0 }, instance) => {
      if (instance.scrollElement) instance.scrollElement.scrollTop = offset + adjustments;
    },
    overscan: OVERSCAN,
  });

  // The pinned first column covers what scrolls under it: on a narrow screen it takes no more than
  // a share of the table's width, or no other field would ever show beside it.
  const viewWidth = virtualizer.scrollRect?.width ?? 0;
  const widths = useMemo(() => {
    const natural = columnWidths(columns, tableRows, compact);
    if (viewWidth > 0 && natural.length > 1) {
      natural[0] = Math.min(natural[0], Math.max(PINNED_MIN_WIDTH, Math.round(viewWidth * PINNED_MAX_SHARE)));
    }
    return natural;
  }, [columns, tableRows, compact, viewWidth]);
  const totalWidth = widths.reduce((sum, width) => sum + width, 0);

  const indexById = useMemo(() => new Map(rows.map((row, index) => [row.id, index])), [rows]);
  const [active, setActive] = useState<Active>({ header: false, rowId: null, column: 0 });
  // The keyboard's row by its id; a row that is no longer shown hands the keyboard to the first.
  const activeRow = active.header || rows.length === 0 ? -1 : active.rowId !== null ? (indexById.get(active.rowId) ?? 0) : 0;
  const activeColumn = Math.min(active.column, columns.length - 1);
  const markedIndex = markedId === null ? -1 : (indexById.get(markedId) ?? -1);

  const rowElementId = (index: number) => `${gridId}-row-${index}`;
  const headElementId = (index: number) => `${gridId}-head-${index}`;

  /**
   * Scrolls a row into view under the pinned header. By the rows' measures and the box as it is
   * now: the virtualizer's own offsets count the box's border and a sideways scrollbar as room.
   */
  const reveal = (index: number) => {
    const scroller = scrollRef.current;
    const item = index < 0 ? undefined : virtualizer.measurementsCache[index];
    if (!scroller || !item) return;
    // What scrolls starts with the header (the virtualizer's `scrollMargin`), which stays on top.
    const top = item.start - rowHeight;
    if (top < scroller.scrollTop) scroller.scrollTop = top;
    else if (item.end > scroller.scrollTop + scroller.clientHeight) {
      // A row taller than the room (a marked row's values wrap) shows from its top.
      scroller.scrollTop = Math.min(top, item.end - scroller.clientHeight);
    }
  };

  // Another view (a table, a search, a sort) starts where the marked row is when it has one, else
  // at its top. Rows that only arrive (a live Dataset fetching more) leave the table where it is.
  const revealRef = useRef(reveal);
  revealRef.current = reveal;
  const markedIndexRef = useRef(markedIndex);
  markedIndexRef.current = markedIndex;
  useEffect(() => {
    // The keyboard stays on a header it sorted with; on the rows it goes where the view starts.
    if (markedIndexRef.current >= 0) {
      revealRef.current(markedIndexRef.current);
      setActive((current) => (current.header ? current : { header: false, rowId: markedId, column: current.column }));
    } else {
      if (scrollRef.current) scrollRef.current.scrollTop = 0;
      setActive((current) => (current.header ? current : { header: false, rowId: null, column: current.column }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new view moves the table, not a new mark
  }, [viewKey]);

  const goToRow = (index: number) => {
    if (index < 0 || rows.length === 0) {
      setActive((current) => ({ header: true, rowId: current.rowId, column: current.column }));
      return;
    }
    const next = Math.min(rows.length - 1, index);
    setActive((current) => ({ header: false, rowId: rows[next].id, column: current.column }));
    reveal(next);
  };

  const goToHeader = (index: number) => {
    const next = Math.max(0, Math.min(columns.length - 1, index));
    setActive((current) => ({ header: true, rowId: current.rowId, column: next }));
    // The pinned first header is always in view; another is brought in from the side.
    const scroller = scrollRef.current;
    if (!scroller || next === 0) return;
    const left = widths.slice(0, next).reduce((sum, width) => sum + width, 0);
    const pinned = widths[0];
    if (left - pinned < scroller.scrollLeft) scroller.scrollLeft = left - pinned;
    else if (left + widths[next] > scroller.scrollLeft + scroller.clientWidth) {
      scroller.scrollLeft = left + widths[next] - scroller.clientWidth;
    }
  };

  const mark = (row: RecordRow) => {
    setActive((current) => ({ header: false, rowId: row.id, column: current.column }));
    onMark(row);
  };
  const show = (row: RecordRow) => {
    mark(row);
    onShow(row);
    // A press on the row's own button leaves focus on a button that may scroll away: the table
    // keeps it. Focus that `onShow` sent elsewhere (a phone's pane closing) stays where it went.
    const scroller = scrollRef.current;
    if (scroller && scroller !== document.activeElement && scroller.contains(document.activeElement)) {
      scroller.focus({ preventScroll: true });
    }
  };
  const sortBy = (index: number) => {
    setActive((current) => ({ header: true, rowId: current.rowId, column: index }));
    onSort(columns[index].id);
    scrollRef.current?.focus({ preventScroll: true });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.defaultPrevented) return;
    // A press on a button inside (a reader's own way in) is that button's.
    if ((event.target as Element).tagName === "BUTTON" && (event.key === "Enter" || event.key === " ")) return;
    const onHeader = activeRow < 0;
    const page = Math.max(1, Math.floor(((scrollRef.current?.clientHeight ?? 0) - rowHeight) / rowHeight));
    const row = onHeader ? undefined : rows[activeRow];
    switch (event.key) {
      case "ArrowDown":
        goToRow(activeRow + 1);
        break;
      case "ArrowUp":
        goToRow(activeRow - 1);
        break;
      case "PageDown":
        goToRow(Math.max(0, activeRow) + page);
        break;
      case "PageUp":
        goToRow(Math.max(0, activeRow - page));
        break;
      case "Home":
        goToRow(0);
        break;
      case "End":
        goToRow(rows.length - 1);
        break;
      case "ArrowRight":
        if (onHeader) goToHeader(activeColumn + 1);
        else scrollRef.current?.scrollBy({ left: SIDE_STEP });
        break;
      case "ArrowLeft":
        if (onHeader) goToHeader(activeColumn - 1);
        else scrollRef.current?.scrollBy({ left: -SIDE_STEP });
        break;
      case "Enter":
        if (onHeader) sortBy(activeColumn);
        else if (row) show(row);
        else return;
        break;
      case " ":
        if (onHeader) sortBy(activeColumn);
        else if (row) onMark(row.id === markedId ? null : row);
        else return;
        break;
      case "Escape":
        // Escape takes off a mark the person can see; with none in view, it is the pane's (it closes).
        if (markedIndex < 0) return;
        onMark(null);
        event.stopPropagation();
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  // The rows keep one set of handlers for their whole life, so a row redraws only when it changes.
  const handlers = useRef({ mark, show });
  handlers.current = { mark, show };
  const markRow = useCallback((row: RecordRow) => handlers.current.mark(row), []);
  const showRow = useCallback((row: RecordRow) => handlers.current.show(row), []);

  const virtualRows = virtualizer.getVirtualItems();
  // The active row is named only while it is in the page: scrolled out of reach it is not drawn.
  const activeElementId =
    activeRow < 0
      ? headElementId(activeColumn)
      : virtualRows.some((item) => item.index === activeRow)
        ? rowElementId(activeRow)
        : undefined;
  const markedRow = markedIndex >= 0 ? rows[markedIndex] : undefined;
  // As tall as its rows up to `visibleRows`, and never squeezed under a handful of them: in a box
  // too short for that, the box scrolls.
  const tall = (count: number) => rowHeight * (1 + Math.max(1, Math.min(count, rows.length))) + 2;
  const height = visibleRows === undefined ? undefined : tall(visibleRows);
  const minHeight = tall(MIN_ROWS);

  return (
    <>
      <div
        ref={scrollRef}
        role="grid"
        aria-label={label}
        aria-describedby={keysId}
        aria-readonly="true"
        // The line that says nothing matches is a row too.
        aria-rowcount={1 + Math.max(1, rows.length)}
        aria-colcount={columns.length}
        aria-activedescendant={activeElementId}
        tabIndex={0}
        data-records-grid=""
        onKeyDown={onKeyDown}
        style={{ height, minHeight }}
        className={cn(
          "relative overflow-auto overscroll-contain rounded-lg border border-border bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          // The row, or the header, the keyboard is on: shown while the table has the keyboard.
          "[&:focus-visible_[data-active=true]>*]:shadow-[inset_0_2px_0_hsl(var(--ring)),inset_0_-2px_0_hsl(var(--ring))]",
          "[&:focus-visible_[data-active-head=true]]:shadow-[inset_0_0_0_2px_hsl(var(--ring))]",
          height === undefined ? "flex-1" : "shrink",
          className,
        )}
      >
        <div role="rowgroup" style={{ width: totalWidth }} className="sticky top-0 z-20 min-w-full">
          <div role="row" aria-rowindex={1} style={{ height: rowHeight }} className="flex w-full border-b border-border bg-muted">
            {columns.map((column, index) => {
              const sorted = sort?.column === column.id ? sort.direction : undefined;
              const Icon = sorted === undefined ? ChevronsUpDown : sorted === "ascending" ? ArrowUp : ArrowDown;
              const next = sorted === undefined ? RECORDS_COPY.sortAscending : sorted === "ascending" ? RECORDS_COPY.sortDescending : RECORDS_COPY.sortOff;
              return (
                <div
                  key={column.id}
                  id={headElementId(index)}
                  role="columnheader"
                  aria-sort={sorted ?? "none"}
                  data-active-head={activeRow < 0 && activeColumn === index ? "true" : undefined}
                  style={{ width: widths[index], flexGrow: index === columns.length - 1 ? 1 : 0 }}
                  className={cn(CELL, "items-center px-0", index === 0 && PINNED, column.numeric && "justify-end")}
                >
                  <button
                    type="button"
                    tabIndex={-1}
                    title={fillMessage(next, { column: column.label })}
                    onClick={() => sortBy(index)}
                    className={cn(
                      "group/sort flex h-full min-w-0 max-w-full items-center gap-1 px-2.5 text-muted-foreground hover:text-foreground focus-visible:outline-none",
                      isFileWord(column) ? "font-mono text-xs" : "text-caption font-medium",
                      column.numeric && "flex-row-reverse",
                      sorted && "text-foreground",
                    )}
                  >
                    <span className="truncate">{column.label}</span>
                    <Icon
                      aria-hidden="true"
                      className={cn("h-3 w-3 shrink-0", sorted ? "text-signal" : "opacity-0 group-hover/sort:opacity-60")}
                    />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
        <div
          role="rowgroup"
          style={{ width: totalWidth, height: Math.max(rowHeight, virtualizer.getTotalSize()) }}
          className="relative min-w-full"
        >
          {rows.length === 0 ? (
            <div role="row" aria-rowindex={2} className="sticky left-0 flex w-full items-center" style={{ height: rowHeight }}>
              <div role="gridcell" aria-colspan={columns.length} className="px-3 text-caption text-muted-foreground">
                {needle ? fillMessage(RECORDS_COPY.noMatch, { name, search: search.trim() }) : RECORDS_COPY.empty}
              </div>
            </div>
          ) : (
            virtualRows.map((item) => {
              const row = rows[item.index];
              if (!row) return null;
              const marked = item.index === markedIndex;
              return (
                <Row
                  key={row.id}
                  id={rowElementId(item.index)}
                  row={row}
                  index={item.index}
                  start={item.start - rowHeight}
                  height={rowHeight}
                  columns={columns}
                  widths={widths}
                  needle={needle}
                  marked={marked}
                  active={item.index === activeRow}
                  note={needle ? matchedElsewhere(row) : null}
                  offer={marked ? <Offer row={row} status={markedStatus} onShow={showRow} /> : null}
                  measure={virtualizer.measureElement}
                  onMark={markRow}
                  onShow={showRow}
                />
              );
            })
          )}
        </div>
      </div>
      <p id={keysId} className="sr-only">
        {RECORDS_COPY.keys}
      </p>
      <p role="status" className="sr-only">
        {markedRow ? rowWords(markedRow, RECORDS_COPY.marked, RECORDS_COPY.markedLink) : ""}
      </p>
    </>
  );
};
