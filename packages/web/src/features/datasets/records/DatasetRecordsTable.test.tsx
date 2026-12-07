// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { importedRecords, withGraphFacts } from "./datasetRecords";
import { DatasetRecordsTable, type DatasetRecordsTableProps } from "./DatasetRecordsTable";
import { recordsTable, type TableRef } from "./recordsModel";

import { useGraphStore } from "@/entities/brain/store";
import { foldGroupingKind, groupFoldQueryId, isGroupFolded } from "@/entities/query/command/groupFold";
import { setLiveGrouping } from "@/entities/query/command/groupingCommands";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { importGraphFile } from "@/features/datasets/model/importGraph";
import { graphFactsFor } from "@/features/graph-facts/graphFacts";
import { hideSelectedNodes } from "@/features/interaction/lib/hideSelection";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { getSelectedEdgeKeys, getSelectedNodeIds } from "@/features/interaction/state/selectedIds";
import { clearSelection } from "@/features/interaction/state/selectionActions";
import { SELECTION_SINGLETON_ID } from "@/features/interaction/state/selectionLayerCommands";
import { setLineEnabled } from "@/features/scene/query-explorer/registry/queryLineCommands";
import { queryClient } from "@/shared/api/queryClient";

/** A small made-up library: Books with seven fields, Authors, and who wrote what, in which year. */
const LIBRARY = JSON.stringify({
  directed: true,
  nodes: [
    { id: "b1", label: "Dune", type: "Book", pages: 612, genre: "science fiction", year: 1965, shelf: "A", copies: 3, rating: 4.3, isbn: "0441013597" },
    { id: "b2", label: "Emma", type: "Book", pages: 474, genre: "novel", year: 1815, shelf: "B", copies: 1, rating: 4.0, isbn: "0141439580" },
    { id: "b3", label: "Ulysses", type: "Book", pages: 1040, genre: "novel", year: 1922, shelf: "C", copies: 2, rating: 3.8, isbn: "0199535671" },
    { id: "a1", label: "Frank Herbert", type: "Author", born: 1920 },
    { id: "a2", label: "Jane Austen", type: "Author", born: 1775 },
  ],
  links: [
    { source: "a1", target: "b1", relation: "wrote", year: 1965 },
    { source: "a2", target: "b2", relation: "wrote", year: 1815 },
  ],
});

const BOOKS: TableRef = { type: "kind", key: "Book" };
const WROTE: TableRef = { type: "relation", key: "wrote" };

/** The table as whoever mounts it holds it: the search text lives outside. */
const Mounted = (props: Omit<DatasetRecordsTableProps, "search" | "onSearchChange">) => {
  const [search, setSearch] = useState("");
  return <DatasetRecordsTable {...props} search={search} onSearchChange={setSearch} />;
};

const importLibrary = async (): Promise<string> => (await importGraphFile({ name: "library.json", text: LIBRARY })).sourceId;

/**
 * A table's columns by their headers, in the order the Dataset's own record gives them, then its
 * Graph facts (#216), as the table reads them.
 */
const columnsOf = (sourceId: string, table: TableRef): string[] =>
  recordsTable(
    withGraphFacts(importedRecords(getImportedDataset(sourceId)!), graphFactsFor(useGraphStore.getState().brain)),
    table,
  )!.columns.map((column) => column.label);

// An open menu hides the rest of the page from readers; the table is still there to be looked at.
const grid = () => screen.getByRole("grid", { hidden: true });
/** What a row is called by: its first cell's own text (a marked row's first cell holds its offer too). */
const nameIn = (row: Element) => row.querySelector('[role="rowheader"] [data-cell-text]')?.textContent ?? null;
const dataRows = () => within(grid()).getAllByRole("row").filter((row) => row.hasAttribute("data-row"));
/** What each row is called by, top to bottom. */
const rowNames = () => dataRows().map(nameIn);
const headers = () => within(grid()).getAllByRole("columnheader", { hidden: true }).map((cell) => cell.textContent);
const header = (name: string) => within(grid()).getByRole("columnheader", { name });
const rowOf = (name: string) => dataRows().find((row) => nameIn(row) === name)!;
const markedRows = () => dataRows().filter((row) => row.getAttribute("aria-selected") === "true").map(nameIn);
const notice = () => document.querySelector("[data-records-notice]")?.textContent ?? null;
const summary = () => document.querySelector("[data-records-summary]")!.textContent;

/** The camera focus intents a "Show in the Scene" sent, in order. */
const framed = () => vi.mocked(useInteractionHubStore.getState().dispatchIntent).mock.calls.map(([intent]) => intent);

const realDispatchIntent = useInteractionHubStore.getState().dispatchIntent;
const sizes = ["offsetHeight", "offsetWidth"] as const;
const realSizes = sizes.map((name) => Object.getOwnPropertyDescriptor(HTMLElement.prototype, name));

// jsdom lays nothing out, so the table would see no room and draw no rows: give every box a size.
beforeAll(() => {
  for (const name of sizes) Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => 600 });
});
afterAll(() => {
  sizes.forEach((name, index) => {
    const real = realSizes[index];
    if (real) Object.defineProperty(HTMLElement.prototype, name, real);
  });
});

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
  clearSelection();
  useInteractionHubStore.setState({ dispatchIntent: vi.fn() });
});

afterEach(() => {
  cleanup();
  useInteractionHubStore.setState({ dispatchIntent: realDispatchIntent });
});

describe("the table of a kind's nodes", () => {
  it("shows a row per node and a column per field, as a grid a reader can name", async () => {
    const sourceId = await importLibrary();
    render(<Mounted sourceId={sourceId} table={BOOKS} variant="full" />);
    expect(grid().getAttribute("aria-label")).toBe("Book, 3 nodes");
    expect(grid().getAttribute("aria-rowcount")).toBe("4");
    // The first ten fields show; the role (#144), the eleventh, waits in the Columns menu.
    expect(headers()).toEqual(columnsOf(sourceId, BOOKS).filter((label) => label !== "role"));
    expect(headers()[0]).toBe("Name");
    expect([...headers()].sort()).toEqual(["Name", "copies", "genre", "id", "isbn", "number of links", "pages", "rating", "shelf", "type", "year"]);
    expect(rowNames()).toEqual(["Dune", "Emma", "Ulysses"]);
    const cells = within(rowOf("Dune")).getAllByRole("gridcell").map((cell) => cell.textContent);
    expect(Object.fromEntries(headers().slice(1).map((name, index) => [name, cells[index]]))).toEqual({
      pages: "612",
      genre: "science fiction",
      year: "1965",
      shelf: "A",
      copies: "3",
      rating: "4.3",
      isbn: "0441013597",
      id: "b1",
      type: "Book",
      // A Graph fact (#216), after the file's own fields: Frank Herbert wrote it.
      "number of links": "1",
    });
    // Name is what a row is called by, not a field.
    expect(summary()).toContain("3 nodes, 10 of 11 fields. Read only.");
  });

  it("opens on the Dataset's first kind when asked for none, or for one it does not have", async () => {
    const sourceId = await importLibrary();
    const { rerender } = render(<Mounted sourceId={sourceId} table={null} variant="full" />);
    expect(grid().getAttribute("aria-label")).toBe("Book, 3 nodes");
    rerender(<Mounted sourceId={sourceId} table={{ type: "kind", key: "Gone" }} variant="full" />);
    expect(grid().getAttribute("aria-label")).toBe("Book, 3 nodes");
  });

  it("is small in the pane: the first four fields, and no Columns menu", async () => {
    const sourceId = await importLibrary();
    render(<Mounted sourceId={sourceId} table={BOOKS} variant="compact" />);
    expect(headers()).toEqual(columnsOf(sourceId, BOOKS).slice(0, 4));
    expect(summary()).toBe("3 nodes, 3 of 11 fields. Read only.");
    expect(screen.queryByRole("button", { name: /Columns/ })).toBeNull();
  });

  it("says there is nothing for a Dataset with no nodes", () => {
    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
    render(<Mounted sourceId="wd-1" table={null} variant="compact" />);
    expect(screen.queryByRole("grid")).toBeNull();
    expect(screen.getByText("Nothing here yet.")).toBeTruthy();
  });
});

describe("sorting", () => {
  it("steps a header through ascending, descending and off, and says so", async () => {
    const sourceId = await importLibrary();
    render(<Mounted sourceId={sourceId} table={BOOKS} variant="full" />);
    expect(header("pages").getAttribute("aria-sort")).toBe("none");

    // Numbers as numbers: as text, 1040 would come before 474.
    fireEvent.click(within(header("pages")).getByRole("button"));
    expect(header("pages").getAttribute("aria-sort")).toBe("ascending");
    expect(rowNames()).toEqual(["Emma", "Dune", "Ulysses"]);

    fireEvent.click(within(header("pages")).getByRole("button"));
    expect(header("pages").getAttribute("aria-sort")).toBe("descending");
    expect(rowNames()).toEqual(["Ulysses", "Dune", "Emma"]);

    fireEvent.click(within(header("pages")).getByRole("button"));
    expect(header("pages").getAttribute("aria-sort")).toBe("none");
    expect(rowNames()).toEqual(["Dune", "Emma", "Ulysses"]);
  });

  it("sorts by text, and one column at a time", async () => {
    const sourceId = await importLibrary();
    render(<Mounted sourceId={sourceId} table={BOOKS} variant="full" />);
    fireEvent.click(within(header("pages")).getByRole("button"));
    fireEvent.click(within(header("Name")).getByRole("button"));
    fireEvent.click(within(header("Name")).getByRole("button"));
    expect(header("Name").getAttribute("aria-sort")).toBe("descending");
    expect(header("pages").getAttribute("aria-sort")).toBe("none");
    expect(rowNames()).toEqual(["Ulysses", "Emma", "Dune"]);
  });
});

describe("search", () => {
  it("keeps the rows that show the text, and says how many of how many", async () => {
    const sourceId = await importLibrary();
    render(<Mounted sourceId={sourceId} table={BOOKS} variant="full" />);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search Book" }), { target: { value: "novel" } });
    expect(rowNames()).toEqual(["Emma", "Ulysses"]);
    expect(grid().getAttribute("aria-label")).toBe("Book, 2 of 3 nodes");
    expect(summary()).toContain("2 of 3 nodes, 10 of 11 fields.");
    // The text is marked where a cell shows it.
    expect(within(rowOf("Emma")).getByText("novel").tagName).toBe("MARK");
  });

  it("says so when nothing matches, and comes back when the search is cleared", async () => {
    const sourceId = await importLibrary();
    render(<Mounted sourceId={sourceId} table={BOOKS} variant="full" />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zebra" } });
    expect(within(grid()).getByText("Nothing in Book matches “zebra”.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear the search" }));
    expect(rowNames()).toEqual(["Dune", "Emma", "Ulysses"]);
  });

  it("looks in every field, shown or not, and says on the row where it matched", async () => {
    const sourceId = await importLibrary();
    render(<Mounted sourceId={sourceId} table={BOOKS} variant="compact" />);
    // The file's id is one of the last fields: the small table does not show it.
    expect(headers()).not.toContain("id");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "b1" } });
    expect(rowNames()).toEqual(["Dune"]);
    expect(within(rowOf("Dune")).getByRole("rowheader").textContent).toContain("matches in id");
    // A row that shows what it matched says nothing more.
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "dune" } });
    expect(within(rowOf("Dune")).getByRole("rowheader").textContent).toBe("Dune");
  });

  it("does not count accents or case", async () => {
    const cafes = JSON.stringify({
      nodes: [
        { id: "c1", label: "Café Müller", type: "Place" },
        { id: "c2", label: "Tea Room", type: "Place" },
      ],
      links: [],
    });
    const { sourceId } = await importGraphFile({ name: "cafes.json", text: cafes });
    render(<Mounted sourceId={sourceId} table={null} variant="full" />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "cafe" } });
    expect(rowNames()).toEqual(["Café Müller"]);
    expect(within(rowOf("Café Müller")).getByText("Café").tagName).toBe("MARK");
  });
});

describe("the Columns menu", () => {
  const LONG = JSON.stringify({
    nodes: [
      {
        id: "p1",
        label: "Bracket",
        type: "Part",
        ...Object.fromEntries(Array.from({ length: 14 }, (_, index) => [`field_${String(index + 1).padStart(2, "0")}`, index + 1])),
      },
    ],
    links: [],
  });
  const PARTS: TableRef = { type: "kind", key: "Part" };
  const openMenu = () => {
    const button = screen.getByRole("button", { name: /Columns/ });
    // Radix opens a menu on pointer down.
    fireEvent.pointerDown(button, { button: 0, ctrlKey: false, pointerType: "mouse" });
    return screen.getByRole("menu");
  };

  it("opens with a first handful of fields and keeps the rest in the menu", async () => {
    const { sourceId } = await importGraphFile({ name: "parts.json", text: LONG });
    render(<Mounted sourceId={sourceId} table={null} variant="full" />);
    expect(headers()).toHaveLength(11);
    // The 14 fields, the file's id and kind fields and the number of links (#216); Name is always
    // there and is no field.
    expect(screen.getByRole("button", { name: /Columns/ }).textContent).toContain("10/18");
    expect(summary()).toContain("10 of 18 fields");

    const menu = openMenu();
    expect(within(menu).getByText("8 fields not shown.")).toBeTruthy();
    // What a row is called by cannot be taken off.
    expect(within(menu).getByRole("menuitemcheckbox", { name: /Name/ }).getAttribute("aria-disabled")).toBe("true");

    const hidden = columnsOf(sourceId, PARTS)[11]!;
    expect(within(menu).getByRole("menuitemcheckbox", { name: hidden }).getAttribute("aria-checked")).toBe("false");
    fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: hidden }));
    expect(headers()).toContain(hidden);
    // The menu stays open, and a column goes back to its place in the table's order.
    const [first, second, third] = columnsOf(sourceId, PARTS).slice(1);
    fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitemcheckbox", { name: second! }));
    expect(headers().slice(0, 3)).toEqual(["Name", first, third]);
    fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitemcheckbox", { name: second! }));
    expect(headers().slice(0, 3)).toEqual(["Name", first, second]);
  });

  it("shows every field, and goes back to the first handful", async () => {
    const { sourceId } = await importGraphFile({ name: "parts.json", text: LONG });
    render(<Mounted sourceId={sourceId} table={null} variant="full" />);
    fireEvent.click(within(openMenu()).getByRole("menuitem", { name: "Show all" }));
    expect(headers()).toHaveLength(19);
    fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "Reset" }));
    expect(headers()).toHaveLength(11);
  });

  it("closes on Escape even where the Scene has claimed the key first, and gives focus back to its button", async () => {
    // As the Scene's shortcuts do, on the document and ahead of every menu (`sceneShortcuts.ts`).
    const claim = (event: KeyboardEvent) => {
      if (event.key === "Escape") event.preventDefault();
    };
    document.addEventListener("keydown", claim, true);
    try {
      const { sourceId } = await importGraphFile({ name: "parts.json", text: LONG });
      render(<Mounted sourceId={sourceId} table={null} variant="full" />);
      const menu = openMenu();
      fireEvent.keyDown(menu, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      expect(document.activeElement).toBe(screen.getByRole("button", { name: /Columns/ }));
    } finally {
      document.removeEventListener("keydown", claim, true);
    }
  });
});

describe("a row", () => {
  it("is marked by one click, in place: nothing is selected or framed, and it offers Show in the Scene", async () => {
    const sourceId = await importLibrary();
    render(<Mounted sourceId={sourceId} table={BOOKS} variant="full" />);
    expect(markedRows()).toEqual([]);

    fireEvent.click(rowOf("Emma"));
    expect(markedRows()).toEqual(["Emma"]);
    expect(screen.getByRole("status").textContent).toBe("Emma is marked.");
    expect(within(rowOf("Emma")).getByRole("button", { name: "Show Emma in the Scene" }).textContent).toBe("Show in the Scene");
    expect(getSelectedNodeIds().size).toBe(0);
    expect(framed()).toEqual([]);

    // One row is marked at a time.
    fireEvent.click(rowOf("Dune"));
    expect(markedRows()).toEqual(["Dune"]);
  });

  it("goes to the Scene by its button: the node is selected as a click on it selects it, and framed", async () => {
    const sourceId = await importLibrary();
    render(<Mounted sourceId={sourceId} table={BOOKS} variant="full" />);
    fireEvent.click(rowOf("Emma"));
    fireEvent.click(within(rowOf("Emma")).getByRole("button", { name: "Show Emma in the Scene" }));

    const nodeId = `${sourceId}:b2`;
    expect([...getSelectedNodeIds()]).toEqual([nodeId]);
    // The selection is a Query, as a click in the Scene makes it.
    const selection = useNamedQueryStore.getState().queries.find((query) => query.id === SELECTION_SINGLETON_ID);
    expect(selection?.producer).toMatchObject({ kind: "pipeline", source: { kind: "byId", ids: [nodeId] } });
    expect(framed()).toEqual([{ type: "cameraFocus", mode: "manual", target: { type: "node", id: nodeId } }]);
    expect(markedRows()).toEqual(["Emma"]);
  });

  it("goes by a double click", async () => {
    const sourceId = await importLibrary();
    render(<Mounted sourceId={sourceId} table={BOOKS} variant="full" />);
    fireEvent.doubleClick(rowOf("Ulysses"));
    expect([...getSelectedNodeIds()]).toEqual([`${sourceId}:b3`]);
    expect(framed()).toEqual([{ type: "cameraFocus", mode: "manual", target: { type: "node", id: `${sourceId}:b3` } }]);
    expect(markedRows()).toEqual(["Ulysses"]);
  });

  it("goes by Enter, from the keyboard: arrows move through the rows, Space marks", async () => {
    const sourceId = await importLibrary();
    render(<Mounted sourceId={sourceId} table={BOOKS} variant="full" />);
    const table = grid();
    // One stop for Tab, and the row the keys are on is named to a reader.
    expect(table.tabIndex).toBe(0);
    act(() => table.focus());
    expect(table.getAttribute("aria-activedescendant")).toBe(rowOf("Dune").id);

    fireEvent.keyDown(table, { key: "ArrowDown" });
    expect(table.getAttribute("aria-activedescendant")).toBe(rowOf("Emma").id);
    fireEvent.keyDown(table, { key: " " });
    expect(markedRows()).toEqual(["Emma"]);
    expect(getSelectedNodeIds().size).toBe(0);

    fireEvent.keyDown(table, { key: "ArrowDown" });
    fireEvent.keyDown(table, { key: "ArrowDown" });
    expect(table.getAttribute("aria-activedescendant")).toBe(rowOf("Ulysses").id);
    fireEvent.keyDown(table, { key: "Enter" });
    expect([...getSelectedNodeIds()]).toEqual([`${sourceId}:b3`]);
    expect(framed()).toHaveLength(1);
    expect(markedRows()).toEqual(["Ulysses"]);
  });

  it("sorts from the keyboard: up from the first row are the headers", async () => {
    const sourceId = await importLibrary();
    render(<Mounted sourceId={sourceId} table={BOOKS} variant="full" />);
    const table = grid();
    act(() => table.focus());
    fireEvent.keyDown(table, { key: "ArrowUp" });
    expect(table.getAttribute("aria-activedescendant")).toBe(header("Name").id);
    // Right moves along the headers, as far as the one wanted.
    for (let step = 0; step < headers().indexOf("pages"); step += 1) fireEvent.keyDown(table, { key: "ArrowRight" });
    expect(table.getAttribute("aria-activedescendant")).toBe(header("pages").id);
    fireEvent.keyDown(table, { key: "Enter" });
    expect(header("pages").getAttribute("aria-sort")).toBe("ascending");
    expect(rowNames()).toEqual(["Emma", "Dune", "Ulysses"]);
    // Down again is the first row.
    fireEvent.keyDown(table, { key: "ArrowDown" });
    expect(table.getAttribute("aria-activedescendant")).toBe(rowOf("Emma").id);
  });

  it("takes its mark off on Escape, and leaves Escape alone with none", async () => {
    const sourceId = await importLibrary();
    const onKeyDown = vi.fn();
    render(
      // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- stands for the pane, which closes on Escape
      <div onKeyDown={onKeyDown}>
        <Mounted sourceId={sourceId} table={BOOKS} variant="full" />
      </div>,
    );
    fireEvent.click(rowOf("Emma"));
    fireEvent.keyDown(grid(), { key: "Escape" });
    expect(markedRows()).toEqual([]);
    expect(onKeyDown).not.toHaveBeenCalled();
    fireEvent.keyDown(grid(), { key: "Escape" });
    expect(onKeyDown).toHaveBeenCalledTimes(1);
  });

  it("brings a node that is not drawn into the Scene, then selects and frames it (#263)", async () => {
    const sourceId = await importLibrary();
    render(<Mounted sourceId={sourceId} table={BOOKS} variant="full" />);
    // The Dataset's own record still has the node: its table still lists it, and offers to bring it in.
    act(() => useGraphStore.getState().resetScene());
    fireEvent.click(rowOf("Emma"));
    expect(within(rowOf("Emma")).getByText("Not drawn yet")).toBeTruthy();
    expect(within(rowOf("Emma")).getByRole("button", { name: "Bring Emma into the Scene" })).toBeTruthy();

    fireEvent.doubleClick(rowOf("Emma"));
    await waitFor(() => expect(getSelectedNodeIds().has(`${sourceId}:b2`)).toBe(true));
    // It alone: a lookup of the node, not the whole Dataset again.
    expect(useGraphStore.getState().brain.graph.order).toBe(1);
    expect(framed()).toEqual([{ type: "cameraFocus", mode: "manual", target: { type: "node", id: `${sourceId}:b2` } }]);
    expect(notice()).toBeNull();
  });

  it("keeps its offer up with the Scene: a node hidden after the mark, then shown again", async () => {
    const sourceId = await importLibrary();
    render(<Mounted sourceId={sourceId} table={BOOKS} variant="full" />);
    fireEvent.click(rowOf("Emma"));
    expect(within(rowOf("Emma")).getByRole("button", { name: "Show Emma in the Scene" })).toBeTruthy();
    // Derivation paints the node out of the Scene; nothing else about the table changes.
    act(() => useGraphStore.getState().brain.graph.setNodeAttribute(`${sourceId}:b2`, "active", false));
    await waitFor(() => expect(within(rowOf("Emma")).getByText("Not in the Scene now")).toBeTruthy());
    expect(within(rowOf("Emma")).queryByRole("button")).toBeNull();
    act(() => useGraphStore.getState().brain.graph.setNodeAttribute(`${sourceId}:b2`, "active", true));
    await waitFor(() => expect(within(rowOf("Emma")).getByRole("button", { name: "Show Emma in the Scene" })).toBeTruthy());
  });

  it("names the Query that hides a node, and leaves it hidden", async () => {
    const sourceId = await importLibrary();
    render(<Mounted sourceId={sourceId} table={BOOKS} variant="full" />);
    act(() => {
      hideSelectedNodes([`${sourceId}:b2`]);
      // What derivation paints for that Query.
      useGraphStore.getState().brain.graph.setNodeAttribute(`${sourceId}:b2`, "active", false);
    });
    const hide = useNamedQueryStore.getState().queries.find((query) => query.action === "hide")!;
    fireEvent.click(rowOf("Emma"));
    expect(within(rowOf("Emma")).getByText(`Hidden by “${hide.label}”`)).toBeTruthy();
    expect(within(rowOf("Emma")).queryByRole("button")).toBeNull();
    fireEvent.keyDown(grid(), { key: "Enter" });
    await waitFor(() => expect(notice()).toBe(`Emma is hidden by “${hide.label}”, which stays as it is.`));
    expect(useNamedQueryStore.getState().queries.find((query) => query.id === hide.id)?.enabled).toBe(true);
    expect(getSelectedNodeIds().size).toBe(0);
  });

  it("opens the Group a node is folded into, then selects and frames it", async () => {
    // Groups of three or more: a smaller one is gathered into "other".
    const shelf = JSON.stringify({
      nodes: ["novel", "novel", "novel", "essay", "essay", "essay"].map((genre, index) => ({
        id: `b${index + 1}`,
        label: ["Dune", "Emma", "Ulysses", "Walden", "Nature", "Silence"][index],
        type: "Book",
        genre,
      })),
      links: [],
    });
    const { sourceId } = await importGraphFile({ name: "shelf.json", text: shelf });
    const line = setLiveGrouping({ keys: [{ kind: "field", field: "genre" }] });
    const bookIds = ["b1", "b2", "b3", "b4", "b5", "b6"].map((id) => `${sourceId}:${id}`);
    act(() => {
      foldGroupingKind(line.id, "Book");
      // What derivation paints for the fold: every Book is out of the Scene.
      for (const id of bookIds) useGraphStore.getState().brain.graph.setNodeAttribute(id, "active", false);
    });
    // And what it paints once a Group is opened: its members come back.
    const repaint = useNamedQueryStore.subscribe((state) => {
      const fold = state.queries.find((query) => query.id === groupFoldQueryId(line.id));
      const source = fold?.producer.kind === "pipeline" ? fold.producer.source : null;
      const opened = source?.kind === "and" && source.sources[1]?.kind === "not" && source.sources[1].source.kind === "byId" ? source.sources[1].source.ids : [];
      for (const id of opened) useGraphStore.getState().brain.graph.setNodeAttribute(id, "active", true);
    });
    try {
      render(<Mounted sourceId={sourceId} table={BOOKS} variant="full" />);
      fireEvent.click(rowOf("Emma"));
      expect(within(rowOf("Emma")).getByText("Opens its Group “novel”")).toBeTruthy();
      fireEvent.click(within(rowOf("Emma")).getByRole("button", { name: "Show Emma in the Scene" }));
      await waitFor(() => expect([...getSelectedNodeIds()]).toEqual([`${sourceId}:b2`]));
      expect(framed()).toEqual([{ type: "cameraFocus", mode: "manual", target: { type: "node", id: `${sourceId}:b2` } }]);
      // The Group "novel" opened, all of it, and "essay" stays folded.
      const folded = (id: string) => isGroupFolded(useNamedQueryStore.getState().queries, line.id, [`${sourceId}:${id}`]);
      expect(["b1", "b2", "b3"].map(folded)).toEqual([false, false, false]);
      expect(["b4", "b5", "b6"].map(folded)).toEqual([true, true, true]);
    } finally {
      repaint();
    }
  });

  it("shows a hidden Dataset first, then its node", async () => {
    const sourceId = await importLibrary();
    render(<Mounted sourceId={sourceId} table={BOOKS} variant="full" />);
    const load = () =>
      useNamedQueryStore
        .getState()
        .queries.find((query) => query.producer.kind === "remote" && query.producer.plan.operation.kind === "load")!;
    act(() => setLineEnabled(load(), false));
    await waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBe(0));
    fireEvent.click(rowOf("Emma"));
    expect(within(rowOf("Emma")).getByText("Its Dataset is hidden")).toBeTruthy();
    fireEvent.click(within(rowOf("Emma")).getByRole("button", { name: "Show the Dataset, then Emma" }));
    await waitFor(() => expect([...getSelectedNodeIds()]).toEqual([`${sourceId}:b2`]));
    expect(load().enabled).not.toBe(false);
    expect(framed()).toEqual([{ type: "cameraFocus", mode: "manual", target: { type: "node", id: `${sourceId}:b2` } }]);
  });

  it("keeps the keyboard's row on its node when rows move under it", async () => {
    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
    const fetchInto = (queryId: string, id: string, label: string) =>
      act(async () => {
        await useGraphStore.getState().ingest(
          { nodes: [{ id, label, type: "human", properties: { sourceId: "wd-1", description: `${label}.` } }], links: [] },
          { sourceId: `wd-1:${queryId}` },
        );
      });
    await fetchInto("q1", "wd-1:Q1", "Charles Babbage");
    await fetchInto("q2", "wd-1:Q2", "Grace Hopper");
    render(<Mounted sourceId="wd-1" table={null} variant="full" />);
    fireEvent.click(within(header("Name")).getByRole("button"));
    const table = grid();
    act(() => table.focus());
    // Down from the header just sorted: Charles, then Grace.
    fireEvent.keyDown(table, { key: "ArrowDown" });
    fireEvent.keyDown(table, { key: "ArrowDown" });
    const activeName = () => nameIn(document.getElementById(table.getAttribute("aria-activedescendant")!)!);
    expect(activeName()).toBe("Grace Hopper");
    // A fetch brings in a node that sorts first.
    await fetchInto("q3", "wd-1:Q3", "Ada Lovelace");
    await waitFor(() => expect(rowNames()).toEqual(["Ada Lovelace", "Charles Babbage", "Grace Hopper"]));
    expect(activeName()).toBe("Grace Hopper");
    fireEvent.keyDown(table, { key: "Enter" });
    expect([...getSelectedNodeIds()]).toEqual(["wd-1:Q2"]);
  });

  it("leaves Escape to what is around it when the marked row is searched out of view", async () => {
    const sourceId = await importLibrary();
    const onKeyDown = vi.fn();
    render(
      // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- stands for the pane, which closes on Escape
      <div onKeyDown={onKeyDown}>
        <Mounted sourceId={sourceId} table={BOOKS} variant="full" />
      </div>,
    );
    fireEvent.click(rowOf("Emma"));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "dune" } });
    fireEvent.keyDown(grid(), { key: "Escape" });
    expect(onKeyDown).toHaveBeenCalledTimes(1);
  });

  it("brings the marked row into view when it opens, and again after a sort", async () => {
    const shelf = JSON.stringify({
      nodes: Array.from({ length: 60 }, (_, index) => ({ id: `b${index}`, label: `Book ${String(index).padStart(2, "0")}`, type: "Book", pages: 1000 - index })),
      links: [],
    });
    const { sourceId } = await importGraphFile({ name: "shelf.json", text: shelf });
    // jsdom keeps no scroll position and lays nothing out: keep what the table sets, and give the
    // table the room its 60 rows take.
    const real = ["scrollTop", "scrollHeight", "clientHeight"].map((name) => [name, Object.getOwnPropertyDescriptor(Element.prototype, name)] as const);
    const positions = new WeakMap<Element, number>();
    Object.defineProperty(Element.prototype, "scrollTop", {
      configurable: true,
      get(this: Element) {
        return positions.get(this) ?? 0;
      },
      set(this: Element, value: number) {
        positions.set(this, value);
      },
    });
    Object.defineProperty(Element.prototype, "scrollHeight", { configurable: true, get: () => 61 * 40 });
    Object.defineProperty(Element.prototype, "clientHeight", { configurable: true, get: () => 600 });
    try {
      render(<Mounted sourceId={sourceId} table={null} variant="full" markedId={`${sourceId}:b50`} />);
      const onOpen = grid().scrollTop;
      expect(onOpen).toBeGreaterThan(0);
      // By pages ascending, Book 50 is the tenth row: near the top.
      fireEvent.click(within(header("pages")).getByRole("button"));
      expect(grid().scrollTop).toBeLessThan(onOpen);
    } finally {
      for (const [name, descriptor] of real) if (descriptor) Object.defineProperty(Element.prototype, name, descriptor);
    }
  });

  it("names a cut value in full, as a native hint", async () => {
    const sourceId = await importLibrary();
    // A cell narrower than its text: what the browser measures when a value is cut.
    const widths = { scrollWidth: 400, clientWidth: 100 } as const;
    const real = Object.keys(widths).map((name) => [name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)] as const);
    for (const [name, value] of Object.entries(widths)) {
      Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => value });
    }
    try {
      render(<Mounted sourceId={sourceId} table={BOOKS} variant="full" />);
      const genre = within(rowOf("Dune")).getByText("science fiction");
      expect(genre.getAttribute("title")).toBe("science fiction");
      // The marked row shows its values whole: no hint.
      fireEvent.click(rowOf("Dune"));
      expect(within(rowOf("Dune")).getByText("science fiction").getAttribute("title")).toBeNull();
    } finally {
      for (const [name, descriptor] of real) {
        if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
      }
    }
  });

  it("hands the row to whoever mounts the table, when it shows rows its own way", async () => {
    const sourceId = await importLibrary();
    const onShow = vi.fn();
    const onMarkedChange = vi.fn();
    render(<Mounted sourceId={sourceId} table={BOOKS} variant="full" onShow={onShow} onMarkedChange={onMarkedChange} />);
    fireEvent.doubleClick(rowOf("Dune"));
    expect(onShow).toHaveBeenCalledWith(
      expect.objectContaining({ id: `${sourceId}:b1`, name: "Dune" }),
      expect.objectContaining({ key: "Book" }),
      expect.any(Function),
      { kind: "shown" },
    );
    expect(onMarkedChange).toHaveBeenLastCalledWith(`${sourceId}:b1`);
    expect(getSelectedNodeIds().size).toBe(0);
  });
});

describe("the table of a relation's links", () => {
  it("names both ends of each link, and its own fields", async () => {
    const sourceId = await importLibrary();
    render(<Mounted sourceId={sourceId} table={WROTE} variant="full" />);
    expect(grid().getAttribute("aria-label")).toBe("wrote, 2 links");
    expect(headers().slice(0, 3)).toEqual(["From", "To", "year"]);
    expect(rowNames()).toEqual(["Frank Herbert", "Jane Austen"]);
    expect(within(rowOf("Jane Austen")).getAllByRole("gridcell").slice(0, 2).map((cell) => cell.textContent)).toEqual(["Emma", "1815"]);
  });

  it("selects the link with both its ends, and frames them", async () => {
    const sourceId = await importLibrary();
    render(<Mounted sourceId={sourceId} table={WROTE} variant="full" />);
    fireEvent.click(rowOf("Jane Austen"));
    expect(screen.getByRole("status").textContent).toBe("The link from Jane Austen to Emma is marked.");
    fireEvent.click(within(rowOf("Jane Austen")).getByRole("button", { name: "Show the link from Jane Austen to Emma in the Scene" }));

    const ends = [`${sourceId}:a2`, `${sourceId}:b2`];
    expect([...getSelectedNodeIds()].sort()).toEqual(ends);
    const edges = [...getSelectedEdgeKeys()];
    expect(edges).toHaveLength(1);
    expect(useGraphStore.getState().brain.graph.extremities(edges[0]!)).toEqual(ends);
    expect(framed()).toEqual([{ type: "cameraFocus", mode: "manual", target: { type: "nodes", ids: ends } }]);
  });
});

describe("a live Dataset", () => {
  it("shows what was fetched so far, and more once more is fetched", async () => {
    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
    const fetchInto = (queryId: string, id: string, label: string) =>
      act(async () => {
        await useGraphStore.getState().ingest(
          { nodes: [{ id, label, type: "human", properties: { sourceId: "wd-1", description: `${label}, in a sentence` } }], links: [] },
          { sourceId: `wd-1:${queryId}` },
        );
      });
    await fetchInto("q1", "wd-1:Q1", "Ada Lovelace");
    render(<Mounted sourceId="wd-1" table={null} variant="compact" />);
    expect(grid().getAttribute("aria-label")).toBe("human, 1 node so far");
    // Its description, and its number of links (#216).
    expect(summary()).toBe("1 node so far, 3 of 3 fields. Read only.");

    await fetchInto("q2", "wd-1:Q2", "Alan Turing");
    await waitFor(() => expect(rowNames()).toEqual(["Ada Lovelace", "Alan Turing"]));
    expect(summary()).toBe("2 nodes so far, 3 of 3 fields. Read only.");
  });
});
