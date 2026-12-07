// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The Scene's Fit: Home on the Scene frames everything with it.
const fit = vi.hoisted(() => vi.fn());
vi.mock("@/features/scene/camera/fitCameraToGraph", () => ({ fitCameraToGraph: fit }));
// A phone, when a test says so.
const phone = vi.hoisted(() => ({ value: false }));
vi.mock("@/shared/hooks/useIsPhone", () => ({ useIsPhone: () => phone.value, PHONE_QUERY: "(max-width: 639.98px)" }));

import { useRecordsViewStore } from "./recordsViewStore";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { DatasetsFaces } from "@/features/datasets/drawer/__fixtures__/DatasetsFaces";
import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { importGraphFile, type ImportedGraph } from "@/features/datasets/model/importGraph";
import { dispatchSceneShortcuts } from "@/features/interaction/adapters/sceneShortcuts";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { getSelectedNodeIds } from "@/features/interaction/state/selectedIds";
import { clearSelection, selectNode } from "@/features/interaction/state/selectionActions";
import { openPanel } from "@/features/scene/dock/panelCommands";
import { usePhoneSheetStore } from "@/features/scene/dock/phone/phoneSheetStore";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { queryClient } from "@/shared/api/queryClient";

/** A small made-up library: Books with five fields, Authors, and two relations. */
const LIBRARY = JSON.stringify({
  directed: true,
  nodes: [
    { id: "b1", label: "Dune", type: "Book", pages: 612, genre: "science fiction", year: 1965, shelf: "A", copies: 3 },
    { id: "b2", label: "Emma", type: "Book", pages: 474, genre: "novel", year: 1815, shelf: "B", copies: 1 },
    { id: "b3", label: "Ulysses", type: "Book", pages: 1040, genre: "novel", year: 1922, shelf: "C", copies: 2 },
    { id: "a1", label: "Frank Herbert", type: "Author", born: 1920 },
    { id: "a2", label: "Jane Austen", type: "Author", born: 1775 },
  ],
  links: [
    { source: "a1", target: "b1", relation: "wrote", year: 1965 },
    { source: "a2", target: "b2", relation: "wrote", year: 1815 },
    { source: "b3", target: "b2", relation: "cites" },
  ],
});

const importLibrary = (): Promise<ImportedGraph> => importGraphFile({ name: "library.json", text: LIBRARY });

/** The Datasets face with a Dataset's pane open, as picking its row opens it. */
const openPane = (sourceName: string) => {
  render(
    <MemoryRouter>
      <DatasetsFaces />
    </MemoryRouter>,
  );
  act(() => useDatasetsDrawerStore.getState().setOpen(true));
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${sourceName} `) }));
  return paneNamed(sourceName);
};

/** The pane: a region in the face's place (a Panel's pane is a push). */
const paneNamed = (sourceName: string) => screen.getByRole("region", { name: `${sourceName}, in the Scene` });

/** Radix Tabs pick a tab on mouse down. */
const pickTab = (pane: HTMLElement, name: string) =>
  fireEvent.mouseDown(within(pane).getByRole("tab", { name }), { button: 0 });

const headers = (pane: HTMLElement) =>
  within(within(pane).getByRole("grid")).getAllByRole("columnheader").map((cell) => cell.textContent);
const rowNames = (pane: HTMLElement) =>
  within(within(pane).getByRole("grid")).getAllByRole("rowheader").map((cell) => cell.textContent);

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
  useSceneSessionStore.getState().showScene();
  useRecordsViewStore.setState({ views: {} });
  useDatasetsDrawerStore.setState({
    open: false,
    face: "scene",
    openedSourceId: null,
    openedEntryId: null,
    libraryPaneDismissed: false,
    markedSourceIds: [],
    picks: 0,
  });
});

afterEach(cleanup);

describe("the pane's Data tab (#202)", () => {
  it("is the pane's second tab, beside Shape, which shows first", async () => {
    const library = await importLibrary();
    const pane = openPane(library.sourceName);
    const tabs = within(within(pane).getByRole("tablist", { name: `What to show of ${library.sourceName}` })).getAllByRole("tab");
    expect(tabs.map((tab) => [tab.textContent, tab.getAttribute("aria-selected")])).toEqual([
      ["Shape", "true"],
      ["Data", "false"],
    ]);
    expect(pane.querySelector("[data-dataset-details]")).not.toBeNull();
    expect(within(pane).queryByRole("grid")).toBeNull();

    pickTab(pane, "Data");
    expect(within(pane).getByRole("tab", { name: "Data" }).getAttribute("aria-selected")).toBe("true");
    expect(pane.querySelector("[data-dataset-details]")).toBeNull();
    // The tab names the panel it shows.
    const panel = within(pane).getByRole("tabpanel", { name: "Data" });
    expect(within(pane).getByRole("tab", { name: "Data" }).getAttribute("aria-controls")).toBe(panel.id);
    expect(within(panel).getByRole("grid", { name: "Book, 3 nodes" })).toBeTruthy();
  });

  it("offers the Dataset's kinds, then its relations, each with its count", async () => {
    const library = await importLibrary();
    const pane = openPane(library.sourceName);
    pickTab(pane, "Data");
    const picker = within(pane).getByRole("combobox", { name: "Kind or relation" }) as HTMLSelectElement;
    expect([...picker.querySelectorAll("optgroup")].map((group) => [group.label, [...group.querySelectorAll("option")].map((option) => option.textContent)])).toEqual([
      ["Kinds", ["Book (3)", "Author (2)"]],
      ["Relations", ["wrote (2)", "cites (1)"]],
    ]);
    expect(picker.selectedOptions[0]!.textContent).toBe("Book (3)");
  });

  it("shows the table small: four fields, and how many there are", async () => {
    const library = await importLibrary();
    const pane = openPane(library.sourceName);
    pickTab(pane, "Data");
    expect(headers(pane)).toHaveLength(4);
    expect(headers(pane)[0]).toBe("Name");
    expect(rowNames(pane)).toEqual(["Dune", "Emma", "Ulysses"]);
    // The five fields, the file's id and kind fields and the number of links (#216); Name is what
    // a row is called by.
    expect(pane.querySelector("[data-records-summary]")!.textContent).toBe("3 nodes, 3 of 9 fields. Read only.");
    // The Columns menu waits for the page.
    expect(within(pane).queryByRole("button", { name: /Columns/ })).toBeNull();
  });

  it("shows a relation's links when one is picked, with both ends named", async () => {
    const library = await importLibrary();
    const pane = openPane(library.sourceName);
    pickTab(pane, "Data");
    const picker = within(pane).getByRole("combobox", { name: "Kind or relation" });
    fireEvent.change(picker, { target: { value: "relation:wrote" } });
    expect(within(pane).getByRole("grid", { name: "wrote, 2 links" })).toBeTruthy();
    expect(headers(pane)).toEqual(["From", "To", "year", "relation"]);
    expect(rowNames(pane)).toEqual(["Frank Herbert", "Jane Austen"]);
    expect(within(pane).getByRole("searchbox", { name: "Search wrote" })).toBeTruthy();
  });

  it("searches the table, and starts the search over on another table", async () => {
    const library = await importLibrary();
    const pane = openPane(library.sourceName);
    pickTab(pane, "Data");
    fireEvent.change(within(pane).getByRole("searchbox", { name: "Search Book" }), { target: { value: "19" } });
    expect(rowNames(pane)).toEqual(["Dune", "Ulysses"]);
    expect(pane.querySelector("[data-records-summary]")!.textContent).toBe("2 of 3 nodes, 3 of 9 fields. Read only.");

    fireEvent.change(within(pane).getByRole("combobox", { name: "Kind or relation" }), { target: { value: "kind:Author" } });
    expect((within(pane).getByRole("searchbox", { name: "Search Author" }) as HTMLInputElement).value).toBe("");
    expect(rowNames(pane)).toEqual(["Frank Herbert", "Jane Austen"]);
  });

  it("keeps the table and the search while Shape is looked at", async () => {
    const library = await importLibrary();
    const pane = openPane(library.sourceName);
    pickTab(pane, "Data");
    fireEvent.change(within(pane).getByRole("combobox", { name: "Kind or relation" }), { target: { value: "kind:Author" } });
    fireEvent.change(within(pane).getByRole("searchbox"), { target: { value: "jane" } });

    pickTab(pane, "Shape");
    expect(within(pane).queryByRole("grid")).toBeNull();
    pickTab(pane, "Data");
    expect(within(pane).getByRole("grid", { name: "Author, 1 of 2 nodes" })).toBeTruthy();
    expect((within(pane).getByRole("searchbox") as HTMLInputElement).value).toBe("jane");
  });

  it("says a live Dataset's table is what was fetched so far", async () => {
    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
    await act(async () => {
      await useGraphStore.getState().ingest(
        {
          nodes: [
            { id: "wd-1:Q1", label: "Ada Lovelace", type: "human", properties: { sourceId: "wd-1", description: "mathematician" } },
            { id: "wd-1:Q2", label: "London", type: "city", properties: { sourceId: "wd-1" } },
          ],
          links: [{ id: "wd-1:Q1:P19:Q2", source: "wd-1:Q1", target: "wd-1:Q2", type: "place of birth", properties: { sourceId: "wd-1" } }],
        },
        { sourceId: "wd-1:q1" },
      );
    });
    const pane = openPane("Wikidata");
    pickTab(pane, "Data");
    expect(within(pane).getByRole("grid", { name: "human, 1 node so far" })).toBeTruthy();
    expect(pane.querySelector("[data-records-summary]")!.textContent).toBe("1 node so far, 3 of 3 fields. Read only.");
    const picker = within(pane).getByRole("combobox", { name: "Kind or relation" });
    expect([...picker.querySelectorAll("option")].map((option) => option.textContent)).toEqual([
      "human (1)",
      "city (1)",
      "place of birth (1)",
    ]);
  });

  it("says there is nothing yet for a live Dataset nothing was fetched from", () => {
    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
    const pane = openPane("Wikidata");
    pickTab(pane, "Data");
    expect(within(pane).queryByRole("grid")).toBeNull();
    expect(within(pane).queryByRole("combobox")).toBeNull();
    expect(within(within(pane).getByRole("tabpanel", { name: "Data" })).getByText("Nothing here yet.")).toBeTruthy();
  });
});

describe("the pane and the Scene's keys (#202)", () => {
  // The Scene's own shortcuts, as its keyboard adapter listens: on the document, capture phase.
  const sceneKeys = (event: KeyboardEvent) => dispatchSceneShortcuts(event, "engine-intent");
  const realDispatchIntent = useInteractionHubStore.getState().dispatchIntent;
  beforeEach(() => {
    document.addEventListener("keydown", sceneKeys, true);
    useInteractionHubStore.setState({ dispatchIntent: vi.fn() });
    fit.mockReset();
    clearSelection();
  });
  afterEach(() => {
    document.removeEventListener("keydown", sceneKeys, true);
    useInteractionHubStore.setState({ dispatchIntent: realDispatchIntent });
  });
  const hideQueries = () => useNamedQueryStore.getState().queries.filter((query) => query.action === "hide");

  it("leaves a letter typed on the picker or the table to them: nothing selected is hidden", async () => {
    const library = await importLibrary();
    const pane = openPane(library.sourceName);
    pickTab(pane, "Data");
    act(() => selectNode(`${library.sourceId}:b1`, "replace"));
    const picker = within(pane).getByRole("combobox", { name: "Kind or relation" });
    act(() => picker.focus());
    fireEvent.keyDown(picker, { key: "h" });
    const table = within(pane).getByRole("grid");
    act(() => table.focus());
    fireEvent.keyDown(table, { key: "h" });
    fireEvent.keyDown(table, { key: "g" });
    expect(hideQueries()).toEqual([]);
  });

  it("gives Home in the table to the table: the first row, and the camera stays", async () => {
    const library = await importLibrary();
    const pane = openPane(library.sourceName);
    pickTab(pane, "Data");
    const table = within(pane).getByRole("grid");
    act(() => table.focus());
    fireEvent.keyDown(table, { key: "ArrowDown" });
    fireEvent.keyDown(table, { key: "ArrowDown" });
    const active = () => document.getElementById(table.getAttribute("aria-activedescendant")!)?.getAttribute("data-row");
    expect(active()).toBe(`${library.sourceId}:b3`);
    fireEvent.keyDown(table, { key: "Home" });
    expect(active()).toBe(`${library.sourceId}:b1`);
    expect(fit).not.toHaveBeenCalled();
  });
});

describe("the pane's mark", () => {
  const realDispatchIntent = useInteractionHubStore.getState().dispatchIntent;
  beforeEach(() => {
    useInteractionHubStore.setState({ dispatchIntent: vi.fn() });
    clearSelection();
  });
  afterEach(() => {
    phone.value = false;
    usePhoneSheetStore.setState({ mounted: false, shown: false, tabs: [], active: null });
    useInteractionHubStore.setState({ dispatchIntent: realDispatchIntent });
  });
  const markedIn = (pane: HTMLElement) =>
    [...pane.querySelectorAll('[role="row"][aria-selected="true"]')].map((row) => row.querySelector("[data-cell-text]")?.textContent);

  it("stays on its row while Shape is looked at", async () => {
    const library = await importLibrary();
    const pane = openPane(library.sourceName);
    pickTab(pane, "Data");
    const emma = [...pane.querySelectorAll('[role="row"][data-row]')].find((row) => row.textContent?.startsWith("Emma"))!;
    fireEvent.click(emma);
    pickTab(pane, "Shape");
    pickTab(pane, "Data");
    expect(markedIn(pane)).toEqual(["Emma"]);
  });

  it("on a phone, lowers the sheet to show the row in the Scene, keeping its tab, and comes back to the same table", async () => {
    phone.value = true;
    const library = await importLibrary();
    const pane = openPane(library.sourceName);
    usePhoneSheetStore.setState({ mounted: true, shown: true, tabs: ["datasets"], active: "datasets" });
    pickTab(pane, "Data");
    const emma = [...pane.querySelectorAll('[role="row"][data-row]')].find((row) => row.textContent?.startsWith("Emma"))!;
    fireEvent.click(emma);
    fireEvent.click(within(pane).getByRole("button", { name: "Show Emma in the Scene" }));
    // The sheet lowers first, so the node is framed where it can be seen; the Datasets tab stays (F3).
    expect(usePhoneSheetStore.getState()).toMatchObject({ shown: false, tabs: ["datasets"], active: "datasets" });
    expect(useDatasetsDrawerStore.getState().open).toBe(true);
    await waitFor(() => expect([...getSelectedNodeIds()]).toEqual([`${library.sourceId}:b2`]));
    // Raised again, the pane is on its data, with the row still marked.
    act(() => openPanel("datasets"));
    expect(usePhoneSheetStore.getState().shown).toBe(true);
    const again = paneNamed(library.sourceName);
    expect(within(again).getByRole("tab", { name: "Data" }).getAttribute("aria-selected")).toBe("true");
    expect(markedIn(again)).toEqual(["Emma"]);
  });
});

describe("Open in full", () => {
  it("leads to the Dataset's page on the same table, from under the table (#205)", async () => {
    const library = await importLibrary();
    const pane = openPane(library.sourceName);
    pickTab(pane, "Data");
    const link = within(pane).getByRole("link", { name: "Open in full" });
    expect(link.getAttribute("href")).toBe(`/workspace/datasets/${library.sourceId}?kind=Book`);
    expect(within(pane).getByText("All its records, files and mapping, on a page.")).toBeTruthy();
    // Under the table.
    expect(within(pane).getByRole("grid").compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.change(within(pane).getByRole("combobox", { name: "Kind or relation" }), { target: { value: "relation:wrote" } });
    expect(within(pane).getByRole("link", { name: "Open in full" }).getAttribute("href")).toBe(
      `/workspace/datasets/${library.sourceId}?relation=wrote`,
    );
  });

  it("says what a live Dataset's page holds: no files, no mapping", async () => {
    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
    await act(async () => {
      await useGraphStore.getState().ingest(
        { nodes: [{ id: "wd-1:Q1", label: "Ada Lovelace", type: "human", properties: { sourceId: "wd-1" } }], links: [] },
        { sourceId: "wd-1:q1" },
      );
    });
    const pane = openPane("Wikidata");
    pickTab(pane, "Data");
    expect(within(pane).getByText("What it has fetched so far, and its shape, on a page.")).toBeTruthy();
    expect(within(pane).queryByText("All its records, files and mapping, on a page.")).toBeNull();
  });

  it("carries the search, so the page lands on the same rows", async () => {
    const library = await importLibrary();
    const pane = openPane(library.sourceName);
    pickTab(pane, "Data");
    fireEvent.change(within(pane).getByRole("searchbox"), { target: { value: "science fiction & more " } });
    expect(within(pane).getByRole("link", { name: "Open in full" }).getAttribute("href")).toBe(
      `/workspace/datasets/${library.sourceId}?kind=Book&q=science%20fiction%20%26%20more`,
    );
  });
});
