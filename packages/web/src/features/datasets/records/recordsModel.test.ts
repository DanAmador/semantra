import { describe, expect, it } from "vitest";

import {
  cellText,
  cellValue,
  datasetTables,
  defaultColumns,
  fieldCount,
  foldForSearch,
  nextSort,
  nodeFields,
  recordsTable,
  rowSearch,
  sortRows,
  tableToShow,
  type DatasetRecords,
  type RecordColumn,
  type RecordLink,
  type RecordNode,
  type RecordRow,
  type RecordsTable,
} from "./recordsModel";

/** What the app writes on every node it builds, beside the file's own fields. */
const stamps = (id: string) => ({
  sourceId: "library",
  provenanceRunIds: ["library"],
  importedDatasetId: "library",
  externalId: id,
});

const book = (id: string, name: string, fields: Record<string, unknown>): RecordNode => ({
  id: `library:${id}`,
  name,
  kind: "Book",
  // An imported Dataset gives every node every key: the ones of other kinds are `null`.
  fields: { pages: null, genre: null, in_print: null, born: null, country: null, ...fields, ...stamps(id) },
});

const author = (id: string, name: string, fields: Record<string, unknown>): RecordNode => ({
  id: `library:${id}`,
  name,
  kind: "Author",
  fields: { pages: null, genre: null, in_print: null, born: null, country: null, ...fields, ...stamps(id) },
});

const BOOKS = [
  book("b1", "Dune", { pages: 612, genre: "science fiction", in_print: true }),
  book("b2", "Emma", { pages: 474, genre: "novel", in_print: false }),
  book("b3", "Ulysses", { pages: 1040, genre: "novel" }),
];
const AUTHORS = [
  author("a1", "Frank Herbert", { born: 1920, country: "United States" }),
  author("a2", "Jane Austen", { born: 1775, country: "England" }),
];

const wrote = (id: string, from: RecordNode, to: RecordNode, fields: Record<string, unknown>): RecordLink => ({
  id: `library:${id}`,
  relation: "wrote",
  from: { id: from.id, name: from.name },
  to: { id: to.id, name: to.name },
  fields: { ...fields, sourceId: "library", importedDatasetId: "library", inferred: false },
});

const LIBRARY: DatasetRecords = {
  nodes: [...BOOKS, ...AUTHORS],
  links: [
    wrote("l1", AUTHORS[0]!, BOOKS[0]!, { year: 1965 }),
    wrote("l2", AUTHORS[1]!, BOOKS[1]!, { year: 1815, note: "first edition" }),
    {
      id: "library:l3",
      relation: "cites",
      from: { id: BOOKS[2]!.id, name: "Ulysses" },
      to: { id: BOOKS[1]!.id, name: "Emma" },
      fields: {},
    },
  ],
  soFar: false,
};

const tableOf = (type: "kind" | "relation", key: string, records = LIBRARY): RecordsTable => recordsTable(records, { type, key })!;
const labels = (table: RecordsTable): string[] => table.columns.map((column) => column.label);
const names = (rows: readonly { name: string }[]): string[] => rows.map((row) => row.name);

describe("a Dataset's tables", () => {
  it("lists its kinds and its relations with their counts, most rows first", () => {
    expect(datasetTables(LIBRARY)).toEqual({
      kinds: [
        { type: "kind", key: "Book", name: "Book", count: 3 },
        { type: "kind", key: "Author", name: "Author", count: 2 },
      ],
      relations: [
        { type: "relation", key: "wrote", name: "wrote", count: 2 },
        { type: "relation", key: "cites", name: "cites", count: 1 },
      ],
    });
  });

  it("counts once for each read of the Dataset, however many views ask", () => {
    expect(datasetTables(LIBRARY)).toBe(datasetTables(LIBRARY));
    // Another read (a live Dataset after a fetch) is counted afresh.
    const again = { ...LIBRARY, nodes: LIBRARY.nodes.slice(0, 1) };
    expect(datasetTables(again).kinds).toEqual([{ type: "kind", key: "Book", name: "Book", count: 1 }]);
  });

  it("names the nodes and links a Dataset gives no kind", () => {
    const tables = datasetTables({
      nodes: [{ id: "n", name: "A thing", kind: "", fields: {} }],
      links: [{ id: "l", relation: "", from: { id: "n", name: "A thing" }, to: { id: "n", name: "A thing" }, fields: {} }],
      soFar: false,
    });
    expect(tables.kinds).toEqual([{ type: "kind", key: "", name: "Node", count: 1 }]);
    expect(tables.relations).toEqual([{ type: "relation", key: "", name: "link", count: 1 }]);
  });

  it("opens on the table asked for, else on the first kind, else on the first relation", () => {
    const tables = datasetTables(LIBRARY);
    expect(tableToShow(tables, { type: "relation", key: "cites" })?.key).toBe("cites");
    expect(tableToShow(tables, { type: "kind", key: "Gone" })?.key).toBe("Book");
    expect(tableToShow(tables, null)?.key).toBe("Book");
    expect(tableToShow({ kinds: [], relations: tables.relations }, null)?.key).toBe("wrote");
    expect(tableToShow({ kinds: [], relations: [] }, null)).toBeNull();
  });

  it("has no table for a kind or a relation the Dataset lacks", () => {
    expect(recordsTable(LIBRARY, { type: "kind", key: "Gone" })).toBeNull();
    expect(recordsTable(LIBRARY, { type: "relation", key: "Book" })).toBeNull();
  });
});

describe("a kind's table", () => {
  it("has a row per node and a column per field, what a node is called by first", () => {
    const table = tableOf("kind", "Book");
    expect(table).toMatchObject({ type: "kind", key: "Book", name: "Book", count: 3, soFar: false });
    expect(labels(table)).toEqual(["Name", "pages", "genre", "in_print"]);
    expect(table.rows.map((row) => [row.id, row.name])).toEqual([
      ["library:b1", "Dune"],
      ["library:b2", "Emma"],
      ["library:b3", "Ulysses"],
    ]);
    const [name, pages] = table.columns;
    expect(cellValue(table.rows[0]!, name!)).toBe("Dune");
    expect(cellValue(table.rows[0]!, pages!)).toBe(612);
  });

  it("leaves out the fields only other kinds have a value for", () => {
    // Every node carries every key; an Author's `pages` is null and a Book's `born` is too.
    expect(labels(tableOf("kind", "Author"))).toEqual(["Name", "born", "country"]);
  });

  it("leaves out what the app writes on a node where the Dataset lists no fields: which Dataset and fetch, its id in the file", () => {
    const records: DatasetRecords = {
      nodes: [
        {
          id: "n1",
          name: "Bolt",
          kind: "Part",
          fields: {
            mass: 2,
            center: [0, 1, 2],
            position: [0, 1, 2],
            sourceId: "s",
            provenanceRunIds: ["s"],
            importedDatasetId: "s",
            externalId: "1",
            wikidataUrl: "https://example.org/1",
            extractedAttributes: {},
          },
        },
      ],
      links: [],
      soFar: false,
    };
    expect(labels(tableOf("kind", "Part", records))).toEqual(["Name", "mass", "center", "Place"]);
  });

  it("leaves out the importer's `location` beside a `source_file`, and keeps a file's own", () => {
    const withFields = (fields: Record<string, unknown>): DatasetRecords => ({
      nodes: [{ id: "n", name: "A", kind: "K", fields }],
      links: [],
      soFar: false,
    });
    const stamped = withFields({ source_file: "a.ts", source_location: "L1", location: "a.ts:L1" });
    expect(labels(tableOf("kind", "K", stamped))).toEqual(["Name", "source_file", "source_location"]);
    const own = withFields({ location: "Aisle 4" });
    expect(labels(tableOf("kind", "K", own))).toEqual(["Name", "location"]);
  });

  it("leaves out a field that only repeats what each node is called by", () => {
    const records: DatasetRecords = {
      nodes: [
        { id: "1", name: "Alpha", kind: "K", fields: { label: "Alpha", size: 1 } },
        { id: "2", name: "Beta", kind: "K", fields: { label: "Beta", size: 2 } },
      ],
      links: [],
      soFar: false,
    };
    expect(labels(tableOf("kind", "K", records))).toEqual(["Name", "size"]);
    // A full name that differs from what the node is called by is its own field.
    const cut: DatasetRecords = { ...records, nodes: [{ id: "1", name: "Bolt", kind: "K", fields: { label: "Bolt^Engine" } }] };
    expect(labels(tableOf("kind", "K", cut))).toEqual(["Name", "label"]);
  });

  it("keeps the fields in the order they are first met, whichever node has a value first", () => {
    const records: DatasetRecords = {
      nodes: [
        { id: "1", name: "A", kind: "K", fields: { first: null, second: "x", third: null } },
        { id: "2", name: "B", kind: "K", fields: { first: "y", second: null, third: "z", fourth: 1 } },
      ],
      links: [],
      soFar: false,
    };
    expect(labels(tableOf("kind", "K", records))).toEqual(["Name", "first", "second", "third", "fourth"]);
  });

  it("shows a Dataset's own fields, in its order, when it lists them", () => {
    const records: DatasetRecords = {
      nodes: [
        { id: "1", name: "A", kind: "K", fields: { id: "1", type: "K", size: 3, colour: "red", extra: true } },
        { id: "2", name: "B", kind: "K", fields: { id: "2", type: "K", size: 5, colour: "blue" } },
      ],
      links: [],
      soFar: false,
    };
    expect(labels(tableOf("kind", "K", records))).toEqual(["Name", "id", "type", "size", "colour", "extra"]);
    // Only the fields it lists are columns: `extra` is none of its own, and `gone` has no value.
    const known = { kinds: { K: [{ name: "colour" }, { name: "size" }, { name: "gone" }, { name: "id" }, { name: "type" }] }, linksLast: [] };
    expect(labels(tableOf("kind", "K", { ...records, known }))).toEqual(["Name", "colour", "size", "id", "type"]);
    // A kind it lists nothing for is read as a Dataset that lists nothing.
    expect(labels(tableOf("kind", "K", { ...records, known: { kinds: { Other: [{ name: "type" }] }, linksLast: [] } }))).toEqual([
      "Name",
      "id",
      "type",
      "size",
      "colour",
      "extra",
    ]);
  });

  it("shows a field the Dataset lists, whatever its name, and its place under the app's word", () => {
    const records: DatasetRecords = {
      nodes: [
        {
          id: "1",
          name: "Ann",
          kind: "Player",
          fields: { position: "Goalkeeper", sourceId: "its own", importedDatasetId: "the app's" },
        },
      ],
      links: [],
      soFar: false,
      known: { kinds: { Player: [{ name: "position" }, { name: "sourceId" }] }, linksLast: [] },
    };
    expect(labels(tableOf("kind", "Player", records))).toEqual(["Name", "position", "sourceId"]);
    const placed: DatasetRecords = {
      nodes: [{ id: "1", name: "Bolt", kind: "Part", fields: { position: [1, 2, 3], mass: 2 } }],
      links: [],
      soFar: false,
      known: { kinds: { Part: [{ name: "mass" }, { name: "position", place: true }] }, linksLast: [] },
    };
    const table = tableOf("kind", "Part", placed);
    expect(labels(table)).toEqual(["Name", "mass", "Place"]);
    expect(cellText(cellValue(table.rows[0]!, table.columns[2]!))).toBe("[1, 2, 3]");
  });

  it("reads a position of three numbers as the place where the Dataset lists no fields", () => {
    const withPosition = (position: unknown): DatasetRecords => ({
      nodes: [{ id: "1", name: "A", kind: "K", fields: { position, mass: 1 } }],
      links: [],
      soFar: false,
    });
    expect(labels(tableOf("kind", "K", withPosition([0.5, 1, 2])))).toEqual(["Name", "Place", "mass"]);
    expect(labels(tableOf("kind", "K", withPosition("Striker")))).toEqual(["Name", "position", "mass"]);
  });

  it("counts fields, not what a row is called by nor a link's other end", () => {
    expect(fieldCount(tableOf("kind", "Book").columns)).toBe(3);
    expect(fieldCount(tableOf("relation", "cites").columns)).toBe(0);
    expect(fieldCount(tableOf("relation", "wrote").columns)).toBe(2);
  });

  it("knows a column of numbers from one of anything else", () => {
    const columns = Object.fromEntries(tableOf("kind", "Book").columns.map((column) => [column.label, column.numeric]));
    expect(columns).toEqual({ Name: false, pages: true, genre: false, in_print: false });
  });

  it("opens with what a node is called by and the first fields after it", () => {
    const table = tableOf("kind", "Book");
    expect(defaultColumns(table, 2)).toEqual(["name", "field:pages"]);
    expect(defaultColumns(table, 11)).toEqual(["name", "field:pages", "field:genre", "field:in_print"]);
    expect(defaultColumns(table, 0)).toEqual(["name"]);
  });

  it("reads the attributes extracted for a node when it has any, as Node Details does", () => {
    expect(nodeFields({ sourceId: "s", extractedAttributes: { role: "lead" } })).toEqual({ role: "lead" });
    const plain = { sourceId: "s", extractedAttributes: {}, role: "lead" };
    expect(nodeFields(plain)).toBe(plain);
    expect(nodeFields(undefined)).toEqual({});
  });

  it("says a live Dataset's table holds what was fetched so far", () => {
    expect(tableOf("kind", "Book", { ...LIBRARY, soFar: true }).soFar).toBe(true);
  });
});

describe("a relation's table", () => {
  it("has a row per link, with both ends by name and the link's own fields", () => {
    const table = tableOf("relation", "wrote");
    expect(table).toMatchObject({ type: "relation", key: "wrote", count: 2 });
    expect(labels(table)).toEqual(["From", "To", "year", "note"]);
    const [from, to, year] = table.columns;
    const first = table.rows[0]!;
    expect(first.id).toBe("library:l1");
    expect(first.ends).toEqual({
      from: { id: "library:a1", name: "Frank Herbert" },
      to: { id: "library:b1", name: "Dune" },
    });
    expect([cellValue(first, from!), cellValue(first, to!), cellValue(first, year!)]).toEqual(["Frank Herbert", "Dune", 1965]);
  });

  it("leaves out what the app writes on a link", () => {
    expect(labels(tableOf("relation", "wrote"))).not.toContain("sourceId");
    expect(labels(tableOf("relation", "wrote"))).not.toContain("inferred");
  });

  it("puts the field its links' relation is read from after their other fields", () => {
    const records: DatasetRecords = {
      ...LIBRARY,
      links: LIBRARY.links.map((link) => ({ ...link, fields: { relation: link.relation, ...link.fields } })),
      known: { kinds: {}, linksLast: ["relation"] },
    };
    expect(labels(tableOf("relation", "wrote", records))).toEqual(["From", "To", "year", "note", "relation"]);
  });

  it("is only its two ends when its links carry no fields", () => {
    expect(labels(tableOf("relation", "cites"))).toEqual(["From", "To"]);
  });
});

describe("a cell", () => {
  it("shows a string and a number as they are", () => {
    expect(cellText("Brass hinge")).toBe("Brass hinge");
    expect(cellText(0.4135792468013579)).toBe("0.4135792468013579");
    expect(cellText(0)).toBe("0");
  });

  it("shows a boolean as a word", () => {
    expect(cellText(true)).toBe("yes");
    expect(cellText(false)).toBe("no");
  });

  it("is empty for a field that is null, missing or blank", () => {
    expect(cellText(null)).toBe("");
    expect(cellText(undefined)).toBe("");
    expect(cellText("")).toBe("");
  });

  it("shows a list or an object on one line, whole: the column cuts it, not the text", () => {
    expect(cellText([1, 2, 3])).toBe("[1, 2, 3]");
    expect(cellText(["a", null, true])).toBe("[a, , yes]");
    expect(cellText({ x: 1, tags: ["a", "b"] })).toBe("{x: 1, tags: [a, b]}");
    const long = cellText(Array.from({ length: 40 }, (_, index) => index * 1000));
    expect(long.startsWith("[0, 1000, 2000")).toBe(true);
    expect(long.endsWith("38000, 39000]")).toBe(true);
    expect(long).not.toContain("…");
  });
});

describe("search", () => {
  it("keeps the rows whose shown text holds the search, whatever the case", () => {
    const table = tableOf("kind", "Book");
    const search = rowSearch(table.rows, table.columns);
    expect(names(search("NOVEL"))).toEqual(["Emma", "Ulysses"]);
    expect(names(search("612"))).toEqual(["Dune"]);
    expect(names(search("yes"))).toEqual(["Dune"]);
    expect(names(search("nothing like it"))).toEqual([]);
  });

  it("returns every row for an empty search", () => {
    const table = tableOf("kind", "Book");
    expect(rowSearch(table.rows, table.columns)("  ")).toBe(table.rows);
  });

  it("looks only in the columns shown", () => {
    const table = tableOf("kind", "Book");
    const nameOnly = rowSearch(table.rows, table.columns.slice(0, 1));
    expect(names(nameOnly("novel"))).toEqual([]);
    expect(names(nameOnly("emm"))).toEqual(["Emma"]);
  });

  it("looks in every field it is given, and says which one a row matched in", () => {
    const table = tableOf("kind", "Book");
    const search = rowSearch(table.rows, table.columns);
    expect(names(search("science"))).toEqual(["Dune"]);
    const nameOnly = table.columns.slice(0, 1);
    const genre = table.columns.find((column) => column.label === "genre")!;
    expect(search.columnMatching(table.rows[0]!, nameOnly, "science")).toBeUndefined();
    expect(search.columnMatching(table.rows[0]!, [genre], "science")).toBe(genre);
    expect(search.columnMatching(table.rows[0]!, [genre], "  ")).toBeUndefined();
  });

  it("does not count accents, finds a whole list, and finds a large number as shown or in digits", () => {
    const column = (field: string): RecordColumn => ({ id: `field:${field}`, label: field, role: "field", field, numeric: false });
    const row: RecordRow = {
      id: "1",
      name: "Café Müller",
      fields: { big: 1e21, tags: Array.from({ length: 30 }, (_, index) => `tag${index}`) },
    };
    const columns = [{ id: "name", label: "Name", role: "name", numeric: false } as RecordColumn, column("big"), column("tags")];
    const search = rowSearch([row], columns);
    expect(search("cafe")).toHaveLength(1);
    expect(search("MULLER")).toHaveLength(1);
    expect(search("tag29")).toHaveLength(1);
    expect(search("1e+21")).toHaveLength(1);
    expect(search("1000000000000000000000")).toHaveLength(1);
    expect(foldForSearch("Crème Brûlée")).toBe("creme brulee");
  });

  it("finds a link by either end", () => {
    const table = tableOf("relation", "wrote");
    const search = rowSearch(table.rows, table.columns);
    expect(search("dune").map((row) => row.id)).toEqual(["library:l1"]);
    expect(search("austen").map((row) => row.id)).toEqual(["library:l2"]);
  });
});

describe("sort", () => {
  const table = tableOf("kind", "Book");
  const column = (label: string) => table.columns.find((entry) => entry.label === label)!;

  it("steps a header through ascending, descending, then off", () => {
    const ascending = nextSort(null, "field:pages");
    expect(ascending).toEqual({ column: "field:pages", direction: "ascending" });
    const descending = nextSort(ascending, "field:pages");
    expect(descending).toEqual({ column: "field:pages", direction: "descending" });
    expect(nextSort(descending, "field:pages")).toBeNull();
    expect(nextSort(descending, "field:genre")).toEqual({ column: "field:genre", direction: "ascending" });
  });

  it("sorts numbers as numbers", () => {
    // As text, "1040" would come before "474".
    expect(names(sortRows(table.rows, column("pages"), "ascending"))).toEqual(["Emma", "Dune", "Ulysses"]);
    expect(names(sortRows(table.rows, column("pages"), "descending"))).toEqual(["Ulysses", "Dune", "Emma"]);
  });

  it("sorts text without regard to case, and keeps rows that compare equal in their order", () => {
    expect(names(sortRows(table.rows, column("genre"), "ascending"))).toEqual(["Emma", "Ulysses", "Dune"]);
    expect(names(sortRows(table.rows, column("genre"), "descending"))).toEqual(["Dune", "Emma", "Ulysses"]);
    expect(names(sortRows(table.rows, column("Name"), "descending"))).toEqual(["Ulysses", "Emma", "Dune"]);
  });

  it("puts empty cells last, whichever way it sorts", () => {
    expect(names(sortRows(table.rows, column("in_print"), "ascending"))).toEqual(["Emma", "Dune", "Ulysses"]);
    expect(names(sortRows(table.rows, column("in_print"), "descending"))).toEqual(["Dune", "Emma", "Ulysses"]);
  });

  it("leaves the rows as they are with no column", () => {
    expect(sortRows(table.rows, undefined, "ascending")).toBe(table.rows);
  });

  it("puts numbers first, then text, then what is not a number, whatever order the rows come in", () => {
    const row = (id: string, value: unknown): RecordRow => ({ id, name: id, fields: { v: value } });
    const mixed: RecordColumn = { id: "field:v", label: "v", role: "field", field: "v", numeric: false };
    const ids = (rows: readonly RecordRow[]) => rows.map((entry) => entry.id);
    const one = [row("x", 1.25), row("y", 1.5), row("z", "1.7"), row("n", Number.NaN), row("e", null)];
    const two = [row("e", null), row("z", "1.7"), row("n", Number.NaN), row("y", 1.5), row("x", 1.25)];
    expect(ids(sortRows(one, mixed, "ascending"))).toEqual(["x", "y", "z", "n", "e"]);
    expect(ids(sortRows(two, mixed, "ascending"))).toEqual(["x", "y", "z", "n", "e"]);
    expect(ids(sortRows(two, mixed, "descending"))).toEqual(["y", "x", "z", "n", "e"]);
  });

  it("sorts a column of numbers with a NaN in it", () => {
    const row = (id: string, value: unknown): RecordRow => ({ id, name: id, fields: { v: value } });
    const numbers: RecordColumn = { id: "field:v", label: "v", role: "field", field: "v", numeric: true };
    const rows = [row("a", 3), row("b", Number.NaN), row("c", 1), row("d", 2)];
    expect(sortRows(rows, numbers, "ascending").map((entry) => entry.id)).toEqual(["c", "d", "a", "b"]);
  });

  it("sorts a relation's links by their other end", () => {
    const links = tableOf("relation", "wrote");
    const to = links.columns[1]!;
    expect(sortRows(links.rows, to, "descending").map((row) => row.ends!.to.name)).toEqual(["Emma", "Dune"]);
  });
});
