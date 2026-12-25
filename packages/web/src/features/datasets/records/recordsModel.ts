import { RECORDS_COPY } from "./recordsCopy";

import { IMPORTED_DATASET_PROPERTY } from "@/entities/query/lib/importedConnector/datasetGraph";
import { NODE_SIZE_SHARE_PROPERTY } from "@/entities/query/lib/importedConnector/nodeSizes";
import { VIEW_WORDS } from "@/features/datasets/mapping/mappingView";

/**
 * A Dataset's data as tables (#202): one per kind, whose rows are its nodes and whose columns are
 * their fields, and one per relation, whose rows are its links. Pure: `datasetRecords.ts` reads the
 * nodes and links off an imported Dataset or off the Scene, and `RecordsGrid` draws what is built
 * here. Read only; nothing here touches a Query or the Scene.
 */

/** One node of a Dataset, as its table reads it. */
export interface RecordNode {
  /** Its id in the Scene. */
  id: string;
  /** What it is called by: its label. */
  name: string;
  /** Its kind as the Dataset names it; "" when it has none. */
  kind: string;
  /** Its fields: the node's own properties, as they are kept. Never copied, so never written to. */
  fields: Readonly<Record<string, unknown>>;
  /** Its Graph facts (#216), worked out from the Scene's graph, by name; absent where it has none. */
  facts?: Readonly<Record<string, unknown>>;
}

/** One end of a link: a node by its Scene id and its name. */
export interface RecordEnd {
  id: string;
  name: string;
}

/** One link of a Dataset, as its table reads it. */
export interface RecordLink {
  /** Its key in the Scene. */
  id: string;
  /** Its relation as the Dataset names it; "" when it has none. */
  relation: string;
  from: RecordEnd;
  to: RecordEnd;
  fields: Readonly<Record<string, unknown>>;
}

export interface DatasetRecords {
  nodes: readonly RecordNode[];
  links: readonly RecordLink[];
  /** A live Dataset holds only what was fetched so far. */
  soFar: boolean;
  /**
   * The Graph facts a node may have (#216), in order. Each that some row of a kind has is a column of
   * its own after the kind's fields, never one of them.
   */
  facts?: readonly string[];
  /**
   * The fields a Dataset knows it has (an imported one, from its Blueprint). Its kinds' columns
   * are then those fields and no others, whatever they are called. Left out, a kind's columns are
   * the keys its nodes carry, less what the app writes on a node, in the order they are first met.
   */
  known?: KnownFields;
}

export interface KnownFields {
  /** Each kind's own fields, by the kind's key, in the order its table shows them. */
  kinds: Readonly<Record<string, readonly KnownField[]>>;
  /** The fields of a link that go after its others: what a link is read by. */
  linksLast: readonly string[];
}

export interface KnownField {
  /** The field as a node keeps it. */
  name: string;
  /** The node's place, which the read wrote as `[x, y, z]` from the file's own fields. */
  place?: true;
}

/**
 * Which table: a kind's nodes or a relation's links, by the key the Dataset's Blueprint names it
 * with. The same shape a link to a Dataset's page carries (`DatasetPageTarget["table"]`).
 */
export interface TableRef {
  type: "kind" | "relation";
  key: string;
}

export interface TableSummary extends TableRef {
  /** The name a person reads: the key, or a word for nodes or links the Dataset gives no kind. */
  name: string;
  count: number;
}

export const sameTable = (a: TableRef | null | undefined, b: TableRef | null | undefined): boolean =>
  a != null && b != null && a.type === b.type && a.key === b.key;

const kindName = (key: string): string => key || VIEW_WORDS.unnamedKind;
const relationName = (key: string): string => key || VIEW_WORDS.unnamedRelation;

/** Counts by key, most first; a tie keeps the order the keys were first met in. */
const countBy = <T>(items: readonly T[], keyOf: (item: T) => string): [string, number][] => {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(keyOf(item), (counts.get(keyOf(item)) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
};

export interface DatasetTables {
  kinds: TableSummary[];
  relations: TableSummary[];
}

const tablesByRecords = new WeakMap<DatasetRecords, DatasetTables>();

/**
 * A Dataset's tables with their counts: its kinds, then its relations, most rows first. Counted
 * once for each read of the Dataset, however many views (the pane's picker, its table) ask.
 */
export const datasetTables = (records: DatasetRecords): DatasetTables => {
  const known = tablesByRecords.get(records);
  if (known) return known;
  const tables: DatasetTables = {
    kinds: countBy(records.nodes, (node) => node.kind).map(([key, count]) => ({
      type: "kind",
      key,
      name: kindName(key),
      count,
    })),
    relations: countBy(records.links, (link) => link.relation).map(([key, count]) => ({
      type: "relation",
      key,
      name: relationName(key),
      count,
    })),
  };
  tablesByRecords.set(records, tables);
  return tables;
};

/** The table a view opens on: the one asked for while the Dataset has it, else its first kind, else its first relation. */
export const tableToShow = (
  tables: { kinds: readonly TableSummary[]; relations: readonly TableSummary[] },
  asked: TableRef | null | undefined,
): TableSummary | null =>
  [...tables.kinds, ...tables.relations].find((table) => sameTable(table, asked)) ??
  tables.kinds[0] ??
  tables.relations[0] ??
  null;

/* ------------------------------------------------------------------------------------------ */
/* Fields: what is a column, and what is the app's own bookkeeping                             */
/* ------------------------------------------------------------------------------------------ */

/**
 * What the app writes on a node's properties, for a Dataset that does not list its own fields (one
 * read off the Scene): which Dataset and fetch it came from (`buildProvenancedNode`), the imported
 * Dataset it belongs to and its id in the file (`buildImportedDataset`), and what Node Details
 * leaves out of a node's properties too (`nodePropertyTriples.ts`).
 */
const STAMPED_NODE_FIELDS: ReadonlySet<string> = new Set([
  "sourceId",
  "provenanceRunIds",
  IMPORTED_DATASET_PROPERTY,
  "externalId",
  "wikidataUrl",
  "extractedAttributes",
  NODE_SIZE_SHARE_PROPERTY,
]);

/**
 * What the app writes on a link: its Dataset and fetch, and the importer's reading of its
 * confidence. The importer writes them over a file's own fields of those names, so none is lost.
 */
const STAMPED_LINK_FIELDS: ReadonlySet<string> = new Set([
  "sourceId",
  "provenanceRunIds",
  IMPORTED_DATASET_PROPERTY,
  "inferred",
]);

/**
 * `location` is the importer's too, but only beside a `source_file`: it joins that field and
 * `source_location` for the inspector (`buildImportedDataset`). A file's own `location` stays.
 */
const isStampedNodeField = (key: string, fields: Readonly<Record<string, unknown>>): boolean =>
  STAMPED_NODE_FIELDS.has(key) || (key === "location" && "source_file" in fields);

/** Where the read keeps a node's place. */
const PLACE_FIELD = "position";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** `[x, y, z]`, as a read writes a node's place. */
const isPlace = (value: unknown): boolean =>
  Array.isArray(value) && value.length === 3 && value.every((entry) => typeof entry === "number");

/**
 * The fields a node's row reads, from its properties: the attributes extracted for it when it has
 * any, else the properties themselves, as Node Details shows them (`getExtractedDataProperties`).
 */
export const nodeFields = (properties: unknown): Readonly<Record<string, unknown>> => {
  if (!isRecord(properties)) return NO_FIELDS;
  const extracted = properties.extractedAttributes;
  return isRecord(extracted) && Object.keys(extracted).length > 0 ? extracted : properties;
};

export const NO_FIELDS: Readonly<Record<string, unknown>> = Object.freeze({});

const isEmpty = (value: unknown): boolean => value === null || value === undefined || value === "";

/* ------------------------------------------------------------------------------------------ */
/* Cells                                                                                       */
/* ------------------------------------------------------------------------------------------ */

const compact = (value: unknown): string => {
  if (isEmpty(value)) return "";
  if (typeof value === "boolean") return value ? RECORDS_COPY.booleanYes : RECORDS_COPY.booleanNo;
  if (Array.isArray(value)) return `[${value.map(compact).join(", ")}]`;
  if (isRecord(value)) {
    return `{${Object.entries(value)
      .map(([key, entry]) => `${key}: ${compact(entry)}`)
      .join(", ")}}`;
  }
  return String(value);
};

/**
 * A cell as text: a string or a number as it is, a boolean as a word, nothing for a field that is
 * empty or missing, and a list or an object on one line. Whole: its column cuts what does not fit,
 * and the cut text is still there for a hint, a reader and the marked row.
 */
export const cellText = (value: unknown): string => (typeof value === "string" ? value : compact(value));

/** A number as digits, however large or small, for a search typed as the number reads. */
const digitsOf = (value: number): string =>
  value.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 20 });

/**
 * What a search looks through in a cell: its whole text as the cell shows it, and a number both as
 * it is shown (`1e+21`) and in digits.
 */
const searchText = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (typeof value === "number") {
    const shown = String(value);
    return Number.isFinite(value) && /e/i.test(shown) ? `${shown} ${digitsOf(value)}` : shown;
  }
  return compact(value);
};

/** Text as a search compares it: no case, and no accents ("Café" is found by "cafe"). */
export const foldForSearch = (text: string): string =>
  text.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();

/* ------------------------------------------------------------------------------------------ */
/* A table                                                                                     */
/* ------------------------------------------------------------------------------------------ */

/** The column every row is called by, and a link's other end. A field's column is `field:<key>`. */
const NAME_COLUMN = "name";
const TO_COLUMN = "to";
const fieldColumnId = (key: string): string => `field:${key}`;

export interface RecordColumn {
  id: string;
  /** Its header: a field's key as the Dataset names it, or the app's word for a name, an end, a place. */
  label: string;
  /** What it reads: the row's name (a link's "from"), a link's other end, a field by key, or a Graph fact. */
  role: "name" | "to" | "field" | "fact";
  /** The field's key, for a field's column. */
  field?: string;
  /** The Graph fact's name, for a fact's column (#216). */
  fact?: string;
  /** The node's place, `[x, y, z]`: a field, headed by the app's word. */
  place?: true;
  /** Every value it has is a number: right-aligned, and sorted as numbers. */
  numeric: boolean;
}

export interface RecordRow {
  /** The node's id or the link's key in the Scene. */
  id: string;
  /** What the row is called by: a node's name, a link's "from" end's name. */
  name: string;
  /** A link's two ends; absent on a node's row. */
  ends?: { from: RecordEnd; to: RecordEnd };
  fields: Readonly<Record<string, unknown>>;
  /** A node's Graph facts, by name. */
  facts?: Readonly<Record<string, unknown>>;
}

export interface RecordsTable extends TableSummary {
  /** The first column is what a row is called by, and is always shown. */
  columns: RecordColumn[];
  /** In the Dataset's own order. */
  rows: RecordRow[];
  soFar: boolean;
}

/** What a column reads of a row. */
export const cellValue = (row: RecordRow, column: RecordColumn): unknown => {
  if (column.role === "name") return row.name;
  if (column.role === "to") return row.ends?.to.name;
  if (column.role === "fact") return row.facts?.[column.fact!];
  return row.fields[column.field!];
};

/** The columns that are fields or Graph facts: not what a row is called by, nor a link's other end. */
export const fieldCount = (columns: readonly RecordColumn[]): number =>
  columns.filter((column) => column.role === "field" || column.role === "fact").length;

/** Each Graph fact some row has, as a column of its own (#216), in the facts' order. */
const factColumns = (rows: readonly RecordRow[], facts: readonly string[] | undefined): RecordColumn[] =>
  (facts ?? []).flatMap((fact) => {
    const values = rows.map((row) => row.facts?.[fact]).filter((value) => !isEmpty(value));
    if (values.length === 0) return [];
    return [{ id: `fact:${fact}`, label: fact, role: "fact" as const, fact, numeric: values.every((value) => typeof value === "number") }];
  });

/** A field's column, once its values are known: whether any row has one, and whether all are numbers. */
const fieldColumn = (rows: readonly RecordRow[], key: string, place: boolean): RecordColumn | null => {
  let filled = false;
  let numeric = true;
  for (const row of rows) {
    const value = row.fields[key];
    if (isEmpty(value)) continue;
    filled = true;
    if (typeof value !== "number") numeric = false;
  }
  if (!filled) return null;
  return place
    ? { id: fieldColumnId(key), label: RECORDS_COPY.placeColumn, role: "field", field: key, place: true, numeric: false }
    : { id: fieldColumnId(key), label: key, role: "field", field: key, numeric };
};

/**
 * The fields the rows carry, as columns in the order the keys are first met, for a Dataset that
 * does not list its own. A key no row has a value for is no column, nor is what the app writes. A
 * `position` that holds `[x, y, z]` everywhere is the place.
 */
const fieldColumns = (rows: readonly RecordRow[], isStamped: (key: string, fields: Readonly<Record<string, unknown>>) => boolean) => {
  const keys = new Set<string>();
  for (const row of rows) {
    for (const key in row.fields) {
      if (!keys.has(key) && !isStamped(key, row.fields)) keys.add(key);
    }
  }
  const columns: RecordColumn[] = [];
  for (const key of keys) {
    const place = key === PLACE_FIELD && rows.every((row) => isEmpty(row.fields[key]) || isPlace(row.fields[key]));
    const column = fieldColumn(rows, key, place);
    if (column) columns.push(column);
  }
  return columns;
};

/**
 * A kind's own fields as columns, in the Dataset's order: each that some node has a value for. An
 * imported Dataset gives every node every key (`buildImportedDataset` pads them), so without the
 * values a kind would show every other kind's fields, all empty.
 */
const knownColumns = (rows: readonly RecordRow[], known: readonly KnownField[]): RecordColumn[] =>
  known.flatMap((field) => fieldColumn(rows, field.name, field.place === true) ?? []);

/** A field that only repeats what each row is called by (a label kept among the properties) is left out. */
const repeatsName = (rows: readonly RecordRow[], column: RecordColumn): boolean =>
  rows.every((row) => {
    const value = row.fields[column.field!];
    return isEmpty(value) || value === row.name;
  });

/** The columns with some fields moved after the others, each part in its own order. */
const lastAfter = (columns: RecordColumn[], fields: readonly string[] | undefined): RecordColumn[] => {
  if (!fields || fields.length === 0) return columns;
  const last = new Set(fields);
  return [...columns.filter((column) => !last.has(column.field!)), ...columns.filter((column) => last.has(column.field!))];
};

const NAME: RecordColumn = { id: NAME_COLUMN, label: RECORDS_COPY.nameColumn, role: "name", numeric: false };
const FROM: RecordColumn = { id: NAME_COLUMN, label: RECORDS_COPY.fromColumn, role: "name", numeric: false };
const TO: RecordColumn = { id: TO_COLUMN, label: RECORDS_COPY.toColumn, role: "to", numeric: false };

const kindTable = (records: DatasetRecords, summary: TableSummary): RecordsTable => {
  const rows: RecordRow[] = [];
  for (const node of records.nodes) {
    if (node.kind !== summary.key) continue;
    rows.push({ id: node.id, name: node.name, fields: node.fields, ...(node.facts ? { facts: node.facts } : {}) });
  }
  const known = records.known?.kinds[summary.key];
  const fields = (known ? knownColumns(rows, known) : fieldColumns(rows, isStampedNodeField)).filter(
    (column) => column.place || !repeatsName(rows, column),
  );
  return { ...summary, columns: [NAME, ...fields, ...factColumns(rows, records.facts)], rows, soFar: records.soFar };
};

const relationTable = (records: DatasetRecords, summary: TableSummary): RecordsTable => {
  const rows: RecordRow[] = [];
  for (const link of records.links) {
    if (link.relation !== summary.key) continue;
    rows.push({ id: link.id, name: link.from.name, ends: { from: link.from, to: link.to }, fields: link.fields });
  }
  const fields = fieldColumns(rows, (key) => STAMPED_LINK_FIELDS.has(key));
  return { ...summary, columns: [FROM, TO, ...lastAfter(fields, records.known?.linksLast)], rows, soFar: records.soFar };
};

/** One of the Dataset's tables (from `datasetTables`), built. */
export const recordsTableFor = (records: DatasetRecords, summary: TableSummary): RecordsTable =>
  summary.type === "kind" ? kindTable(records, summary) : relationTable(records, summary);

/**
 * One kind's nodes or one relation's links as a table. `null` when the Dataset has no such kind or
 * relation (it left with a correction, or a live Dataset has fetched none yet).
 */
export const recordsTable = (records: DatasetRecords, ref: TableRef): RecordsTable | null => {
  const tables = datasetTables(records);
  const summary = (ref.type === "kind" ? tables.kinds : tables.relations).find((table) => table.key === ref.key);
  return summary ? recordsTableFor(records, summary) : null;
};

/**
 * The columns a table opens with: what a row is called by (and a link's other end) and the first
 * fields after it, up to `limit` columns in all. The rest wait in the Columns menu.
 */
export const defaultColumns = (table: RecordsTable, limit: number): string[] =>
  table.columns.slice(0, Math.max(1, limit)).map((column) => column.id);

/* ------------------------------------------------------------------------------------------ */
/* Search and sort                                                                             */
/* ------------------------------------------------------------------------------------------ */

export interface RowSearch {
  /** The rows any of whose fields hold the search, in their order. */
  (search: string): readonly RecordRow[];
  /** The first of `columns` whose text in `row` holds the search, or undefined. */
  columnMatching: (row: RecordRow, columns: readonly RecordColumn[], search: string) => RecordColumn | undefined;
}

/**
 * A search over every field of a table, shown or not, so a small table and a large one find the
 * same rows. Each row's text is put together once, on the first search, so a keystroke after that
 * only looks through strings. Case and accents do not count.
 */
export const rowSearch = (rows: readonly RecordRow[], columns: readonly RecordColumn[]): RowSearch => {
  let haystacks: string[] | null = null;
  const search = ((text: string) => {
    const needle = foldForSearch(text.trim());
    if (!needle) return rows;
    haystacks ??= rows.map((row) =>
      foldForSearch(columns.map((column) => searchText(cellValue(row, column))).join("\u0001")),
    );
    const texts = haystacks;
    return rows.filter((_, index) => texts[index]!.includes(needle));
  }) as RowSearch;
  search.columnMatching = (row, candidates, text) => {
    const needle = foldForSearch(text.trim());
    if (!needle) return undefined;
    return candidates.find((column) => foldForSearch(searchText(cellValue(row, column))).includes(needle));
  };
  return search;
};

export interface RecordsSort {
  column: string;
  direction: "ascending" | "descending";
}

/** A header steps through ascending, descending, then the Dataset's own order. */
export const nextSort = (sort: RecordsSort | null, columnId: string): RecordsSort | null => {
  if (sort?.column !== columnId) return { column: columnId, direction: "ascending" };
  return sort.direction === "ascending" ? { column: columnId, direction: "descending" } : null;
};

/** Text is compared as a person reads it: no case, no accents, and a run of digits as its number. */
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** Where a value sorts, whichever way: numbers, then text, then what is not a number, then nothing. */
const sortGroup = (value: unknown): number => {
  if (isEmpty(value)) return 3;
  if (typeof value === "number") return Number.isNaN(value) ? 2 : 0;
  return 1;
};

/**
 * The rows in a column's order: numbers as numbers, then anything else by its text. A value that
 * is not a number (NaN) and an empty cell go last, whichever way the column is sorted, and rows
 * that compare equal keep their order.
 */
export const sortRows = (
  rows: readonly RecordRow[],
  column: RecordColumn | undefined,
  direction: RecordsSort["direction"],
): readonly RecordRow[] => {
  if (!column) return rows;
  const sign = direction === "ascending" ? 1 : -1;
  const keyed = rows.map((row) => {
    const value = cellValue(row, column);
    const group = sortGroup(value);
    return { row, group, number: group === 0 ? (value as number) : 0, text: group === 1 ? cellText(value) : "" };
  });
  keyed.sort((a, b) => {
    if (a.group !== b.group) return a.group - b.group;
    if (a.group === 0) return a.number === b.number ? 0 : (a.number < b.number ? -1 : 1) * sign;
    if (a.group === 1) return collator.compare(a.text, b.text) * sign;
    return 0;
  });
  return keyed.map((entry) => entry.row);
};
