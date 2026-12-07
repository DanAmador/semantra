import { Columns3, Search, X } from "lucide-react";
import { useState, type KeyboardEvent } from "react";

import { RECORDS_COPY } from "./recordsCopy";
import { fieldCount, sameTable, type RecordColumn, type TableRef, type TableSummary } from "./recordsModel";

import { fillMessage, fillPlural } from "@/features/datasets/drawer/datasetsCopy";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/primitives/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/primitives/dropdown-menu";

/** The controls beside a Dataset's table (#202): which table, the one search box, and which fields show. */

const FIELD =
  "h-8 min-w-0 rounded-md border border-input bg-background text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:h-10";

const optionValue = (table: TableRef): string => `${table.type}:${table.key}`;

/**
 * Picks a kind's nodes or a relation's links: a plain select, kinds first, each with its count.
 * For the drawer's pane, which has no room for a rail.
 */
export const TableSelect = ({
  kinds,
  relations,
  value,
  onPick,
  className,
}: {
  kinds: readonly TableSummary[];
  relations: readonly TableSummary[];
  value: TableRef | null;
  onPick: (table: TableRef) => void;
  className?: string;
}) => {
  const all = [...kinds, ...relations];
  const option = (table: TableSummary) => (
    <option key={optionValue(table)} value={optionValue(table)}>
      {fillMessage(RECORDS_COPY.tableOption, { name: table.name, count: table.count.toLocaleString("en-US") })}
    </option>
  );
  return (
    <select
      aria-label={RECORDS_COPY.pickTable}
      data-records-picker=""
      value={value ? optionValue(value) : ""}
      onChange={(event) => {
        const picked = all.find((table) => optionValue(table) === event.target.value);
        if (picked && !sameTable(picked, value)) onPick({ type: picked.type, key: picked.key });
      }}
      className={cn(FIELD, "px-2", className)}
    >
      {kinds.length > 0 ? <optgroup label={RECORDS_COPY.kinds}>{kinds.map(option)}</optgroup> : null}
      {relations.length > 0 ? <optgroup label={RECORDS_COPY.relations}>{relations.map(option)}</optgroup> : null}
    </select>
  );
};

/** The one search box: it filters the rows by any text the table shows. */
export const RecordsSearch = ({
  value,
  onChange,
  tableName,
  className,
}: {
  value: string;
  onChange: (search: string) => void;
  tableName: string;
  className?: string;
}) => {
  const label = fillMessage(RECORDS_COPY.search, { name: tableName });
  // Escape empties the box first; an empty box leaves the key to what it sits in (the pane closes).
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Escape" || value === "") return;
    event.preventDefault();
    event.stopPropagation();
    onChange("");
  };
  return (
    <div className={cn("relative flex min-w-0 items-center", className)}>
      <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground" />
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder={label}
        aria-label={label}
        data-records-search=""
        className={cn(FIELD, "w-full pl-8 pr-8 placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden")}
      />
      {value ? (
        <button
          type="button"
          aria-label={RECORDS_COPY.clearSearch}
          onClick={() => onChange("")}
          className="absolute right-1 inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:h-8 max-sm:w-8"
        >
          <X aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </div>
  );
};

/**
 * Which fields are columns. What a row is called by is always shown; the rest are ticked on and
 * off, and the menu stays open while they are. Reset goes back to the fields the table opened with.
 */
export const ColumnsMenu = ({
  columns,
  shown,
  defaults,
  onChange,
}: {
  /** Every column of the table, the always-shown first one included. */
  columns: readonly RecordColumn[];
  /** The ids of the columns shown. */
  shown: readonly string[];
  /** The ids the table opens with. */
  defaults: readonly string[];
  onChange: (shown: string[]) => void;
}) => {
  const [open, setOpen] = useState(false);
  const [first, ...fields] = columns;
  const on = new Set(shown);
  // Fields are counted, not what a row is called by or a link's other end.
  const fieldTotal = fieldCount(columns);
  const fieldsShown = fieldCount(columns.filter((column) => on.has(column.id)));
  const hidden = fieldTotal - fieldsShown;
  // Columns keep the table's order, whatever order they were ticked in.
  const inOrder = (ids: ReadonlySet<string>) => columns.filter((column) => ids.has(column.id)).map((column) => column.id);
  const toggle = (id: string, checked: boolean) => {
    const next = new Set(on);
    if (checked) next.add(id);
    else next.delete(id);
    onChange(inOrder(next));
  };
  /** A row that leaves the menu open when it is picked. */
  const stay = (event: Event) => event.preventDefault();
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" data-columns-button="" className="h-8 shrink-0 gap-1.5 px-2.5 text-caption max-sm:h-10">
          <Columns3 aria-hidden="true" /> {RECORDS_COPY.columns}
          <span className="font-mono text-xs text-muted-foreground">
            {fillMessage(RECORDS_COPY.columnCount, { shown: fieldsShown, count: fieldTotal })}
          </span>
        </Button>
      </DropdownMenuTrigger>
      {/* Escape closes the menu wherever the table is mounted: over a Scene that is not parked, the
          Scene's own Escape has claimed the key by the time the menu is asked (`sceneShortcuts.ts`). */}
      <DropdownMenuContent align="end" className="w-72" onEscapeKeyDown={() => setOpen(false)}>
        <DropdownMenuLabel className="text-sm font-medium">{RECORDS_COPY.columns}</DropdownMenuLabel>
        <DropdownMenuItem
          onSelect={(event) => {
            stay(event);
            onChange(columns.map((column) => column.id));
          }}
          className="text-caption"
        >
          {RECORDS_COPY.columnsShowAll}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={(event) => {
            stay(event);
            onChange([...defaults]);
          }}
          className="text-caption"
        >
          {RECORDS_COPY.columnsReset}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {first ? (
          <DropdownMenuCheckboxItem checked disabled className="text-caption">
            <span className="min-w-0 flex-1 truncate">{first.label}</span>
            <span className="shrink-0 text-xs">{RECORDS_COPY.alwaysShown}</span>
          </DropdownMenuCheckboxItem>
        ) : null}
        {fields.map((column) => (
          <DropdownMenuCheckboxItem
            key={column.id}
            checked={on.has(column.id)}
            onCheckedChange={(checked) => toggle(column.id, checked)}
            onSelect={stay}
            className={cn("text-caption", column.role === "field" && "font-mono text-xs")}
          >
            <span className="min-w-0 flex-1 truncate">{column.label}</span>
          </DropdownMenuCheckboxItem>
        ))}
        {hidden > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="py-1 text-xs font-normal text-muted-foreground">
              {fillPlural(RECORDS_COPY.fieldsNotShown, hidden)}
            </DropdownMenuLabel>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
