// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect } from "react";
import { Link, MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), loading: vi.fn() }),
}));
vi.mock("@/shared/auth/AuthProvider", () => ({ useAuth: () => ({ session: null }) }));
// The Scene's layer, cut down to what this page reaches in it: the Scene card's Workspace line
// and its notice slot, where "Back to its records" is offered.
vi.mock("@/features/scene/PersistentSceneShell", async () => {
  const { WorkspaceLine } = await import("@/features/shell/brand/WorkspaceLine");
  const { RecordsTripNotice } = await import("@/features/shell/brand/RecordsTripNotice");
  const PersistentSceneShell = () => (
    <div data-testid="scene-shell">
      <WorkspaceLine />
      <RecordsTripNotice />
    </div>
  );
  return { PersistentSceneShell };
});
vi.mock("@/shared/ui/primitives/sonner", () => ({ Toaster: () => null }));
vi.mock("@/features/scene/persistence/staticWorkspacePersistence", () => ({
  markStaticWorkspaceHealthy: () => {},
  startStaticWorkspaceAutosave: () => {},
}));

import { AppShell } from "@/app/AppShell";
import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { importGraphFile, type ImportedGraph } from "@/features/datasets/model/importGraph";
import { importedRecords } from "@/features/datasets/records/datasetRecords";
import { recordsTable } from "@/features/datasets/records/recordsModel";
import { recordsPageHref } from "@/features/datasets/records/recordsPage";
import { useRecordsTripStore } from "@/features/datasets/records/recordsTrip";
import { showRowInScene } from "@/features/datasets/records/showInScene";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { getSelectedNodeIds } from "@/features/interaction/state/selectedIds";
import { clearSelection } from "@/features/interaction/state/selectionActions";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { useDatasetPageStore } from "@/features/workspace-pages/dataset/datasetPageStore";
import { datasetPageHref } from "@/features/workspace-pages/datasetPage";
import { DatasetPageRoute } from "@/features/workspace-pages/DatasetPageRoute";
import { WorkspaceOverviewPage } from "@/features/workspace-pages/WorkspaceOverviewPage";
import { queryClient } from "@/shared/api/queryClient";
import { ROUTES } from "@/shared/config/routes";

/**
 * A Dataset's page under the app's real layout (#205): the Scene's layer parked behind it, the
 * page's three parts at their own addresses, the table and search the address holds, the ways in
 * from the overview, and a row shown in the Scene with the way back to it.
 */

/** A made-up library: Books with their fields, Authors, and who wrote what. */
const LIBRARY = JSON.stringify({
  directed: true,
  nodes: [
    { id: "b1", label: "Dune", type: "Book", pages: 612, genre: "science fiction", year: 1965 },
    { id: "b2", label: "Emma", type: "Book", pages: 474, genre: "novel", year: 1815 },
    { id: "b3", label: "Ulysses", type: "Book", pages: 1040, genre: "novel", year: 1922 },
    { id: "a1", label: "Frank Herbert", type: "Author", born: 1920 },
    { id: "a2", label: "Jane Austen", type: "Author", born: 1775 },
  ],
  links: [
    { source: "a1", target: "b1", relation: "wrote", year: 1965 },
    { source: "a2", target: "b2", relation: "wrote", year: 1815 },
    { source: "b3", target: "b2", relation: "cites" },
  ],
});

/** Another, for the menu that switches between them. */
const GARDEN = JSON.stringify({
  nodes: [
    { id: "p1", label: "Rose", type: "Plant" },
    { id: "p2", label: "Fern", type: "Plant" },
  ],
  links: [{ source: "p1", target: "p2", relation: "shades" }],
});

const importLibrary = (): Promise<ImportedGraph> => importGraphFile({ name: "library.json", text: LIBRARY });
const importGarden = (): Promise<ImportedGraph> => importGraphFile({ name: "garden.json", text: GARDEN });

/** As the real Scene route: shows the Scene while it is mounted, hides it after. */
const SceneRoute = () => {
  const { showScene, hideScene } = useSceneSessionStore();
  useEffect(() => {
    showScene();
    return () => hideScene();
  }, [showScene, hideScene]);
  return null;
};

const Where = () => {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
};

/** Goes somewhere as the address bar does, and Back as the browser's button does. */
const Travel = () => {
  const navigate = useNavigate();
  const go = (event: Event) => navigate((event as CustomEvent<string>).detail);
  useEffect(() => {
    window.addEventListener("test:go", go);
    return () => window.removeEventListener("test:go", go);
  });
  return (
    <button type="button" onClick={() => navigate(-1)}>
      browser back
    </button>
  );
};
const goTo = (href: string) => act(() => void window.dispatchEvent(new CustomEvent("test:go", { detail: href })));

const renderApp = (at = "/scene") =>
  render(
    // The app's router runs with these (`main.tsx`): a navigation commits in a transition.
    <MemoryRouter initialEntries={[at]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path={ROUTES.scene} element={<SceneRoute />} />
          <Route path={ROUTES.workspace} element={<WorkspaceOverviewPage />} />
          <Route path={ROUTES.datasetPage} element={<DatasetPageRoute />} />
        </Route>
      </Routes>
      <Where />
      <Travel />
      <Link to={ROUTES.workspace}>go to the overview</Link>
    </MemoryRouter>,
  );

const where = () => screen.getByTestId("where").textContent;
/** The page's own code arrives lazily, the first time a little slowly. */
const SLOW = { timeout: 8000 };
const sceneLayer = () => screen.getByTestId("scene-shell").closest("main")!;
const tab = (name: RegExp) => screen.getByRole("tab", { name });
/** Radix Tabs pick a tab on mouse down. */
const pick = (name: RegExp) => fireEvent.mouseDown(tab(name), { button: 0 });
const grid = () => screen.getByRole("grid");
const nameIn = (row: Element) => row.querySelector('[role="rowheader"] [data-cell-text]')?.textContent ?? null;
const dataRows = () => within(grid()).getAllByRole("row").filter((row) => row.hasAttribute("data-row"));
const rowOf = (name: string) => dataRows().find((row) => nameIn(row) === name)!;
const markedRows = () => dataRows().filter((row) => row.getAttribute("aria-selected") === "true").map(nameIn);
const rail = () => document.querySelector<HTMLElement>('[data-records-rail="rail"]')!;
const search = () => screen.getByRole("searchbox");

const realDispatchIntent = useInteractionHubStore.getState().dispatchIntent;
const session = useSceneSessionStore.getState();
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
  useSceneSessionStore.setState(session, true);
  useDatasetPageStore.setState({ views: {} });
  useRecordsTripStore.setState({ trip: null });
  // The camera is the Scene's: here only what was asked of it is kept.
  useInteractionHubStore.setState({ dispatchIntent: vi.fn() });
});

afterEach(() => {
  cleanup();
  useInteractionHubStore.setState({ dispatchIntent: realDispatchIntent });
});

describe("a Dataset's page under the app's layout (#205)", () => {
  it("opens from its card's name on its Records, with the Scene parked behind it and focus on its title", async () => {
    renderApp();
    const library = await act(importLibrary);
    fireEvent.click(screen.getByRole("link", { name: "go to the overview" }));
    fireEvent.click(await screen.findByRole("link", { name: "library" }, SLOW));

    expect(where()).toBe(`/workspace/datasets/${library.sourceId}`);
    const title = await screen.findByRole("heading", { level: 1, name: /library/ }, SLOW);
    expect(sceneLayer().hasAttribute("inert")).toBe(true);
    expect(document.title).toBe("library · Semantra");
    expect(screen.getByRole("link", { name: "Workspace" }).getAttribute("href")).toBe("/workspace");
    expect(tab(/Records/).getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByRole("tab", { name: /Files/ })).toBeTruthy();
    expect(grid().getAttribute("aria-label")).toBe("Book, 3 nodes");
    await waitFor(() => expect(document.activeElement).toBe(title));
    // The first test loads the overview's and the page's code: under a full run's load, slowly.
  }, 20_000);

  it("gives each part its own address: a tab goes there, and Back comes back", async () => {
    renderApp();
    const library = await act(importLibrary);
    goTo(datasetPageHref(library.sourceId, { part: "records" }));
    await screen.findByRole("grid", {}, SLOW);

    pick(/Files/);
    expect(where()).toBe(`/workspace/datasets/${library.sourceId}/files`);
    const files = screen.getByRole("tabpanel");
    expect(within(files).getByText("Shown as read, not as dropped.")).toBeTruthy();
    expect(within(files).getByText("Gone after a reload.")).toBeTruthy();
    expect(within(files).getByRole("heading", { name: "library.json" })).toBeTruthy();
    // A file under 64 KB shows whole, and offers no next chunk.
    expect(within(files).getByText("The whole file")).toBeTruthy();
    expect(files.querySelector("[data-file-text]")?.textContent).toBe(JSON.stringify(JSON.parse(LIBRARY), null, 2));
    expect(within(files).queryByRole("button", { name: /Show the next/ })).toBeNull();

    pick(/Mapping/);
    expect(where()).toBe(`/workspace/datasets/${library.sourceId}/mapping`);
    expect(screen.getByRole("link", { name: "Open the Mapping panel in the Scene" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "browser back" }));
    expect(where()).toBe(`/workspace/datasets/${library.sourceId}/files`);
    expect(tab(/Files/).getAttribute("aria-selected")).toBe("true");
  });

  it("reads its table and its search from the address, and writes a pick and a search back to it", async () => {
    renderApp();
    const library = await act(importLibrary);
    goTo(`${datasetPageHref(library.sourceId, { part: "records", table: { type: "relation", key: "wrote" } })}&q=austen`);

    expect((await screen.findByRole("grid", {}, SLOW)).getAttribute("aria-label")).toBe("wrote, 1 of 2 links");
    expect(search()).toHaveProperty("value", "austen");
    expect(within(rail()).getByRole("link", { current: true }).textContent).toContain("wrote");

    fireEvent.click(within(rail()).getByRole("link", { name: /Book/ }));
    expect(where()).toBe(`/workspace/datasets/${library.sourceId}?kind=Book`);
    expect(grid().getAttribute("aria-label")).toBe("Book, 3 nodes");

    fireEvent.change(search(), { target: { value: "novel" } });
    expect(where()).toBe(`/workspace/datasets/${library.sourceId}?kind=Book&q=novel`);
    expect(grid().getAttribute("aria-label")).toBe("Book, 2 of 3 nodes");

    // The Records tab leads back to the table and search it last showed.
    pick(/Files/);
    pick(/Records/);
    expect(where()).toBe(`/workspace/datasets/${library.sourceId}?kind=Book&q=novel`);
  });

  it("is where the overview's links and Blueprint picks, and the pane's Open in full, lead", async () => {
    renderApp();
    const library = await act(importLibrary);
    fireEvent.click(screen.getByRole("link", { name: "go to the overview" }));
    const card = await screen.findByRole("group", { name: "library" });
    const linkTo = (name: string) => within(card).getByRole("link", { name }).getAttribute("href");
    expect(linkTo("Records")).toBe(`/workspace/datasets/${library.sourceId}`);
    expect(linkTo("Files")).toBe(`/workspace/datasets/${library.sourceId}/files`);
    expect(linkTo("Mapping")).toBe(`/workspace/datasets/${library.sourceId}/mapping`);
    expect(screen.getByText("Pick a kind on a Blueprint to open its nodes, or a relation to open its links.")).toBeTruthy();

    fireEvent.click(within(card).getByRole("link", { name: "Files" }));
    expect(tab(/Files/).getAttribute("aria-selected")).toBe("true");

    fireEvent.click(screen.getByRole("link", { name: "go to the overview" }));
    const face = await screen.findByRole("figure", { name: "Blueprint of library" });
    fireEvent.click(within(face).getByRole("link", { name: /^Author, 2/ }));
    expect(where()).toBe(`/workspace/datasets/${library.sourceId}?kind=Author`);
    expect(tab(/Records/).getAttribute("aria-selected")).toBe("true");
    expect(grid().getAttribute("aria-label")).toBe("Author, 2 nodes");

    // The pane's "Open in full" carries its table and its search.
    goTo(recordsPageHref(library.sourceId, { type: "kind", key: "Book" }, "dune"));
    expect(grid().getAttribute("aria-label")).toBe("Book, 1 of 3 nodes");
    expect(search()).toHaveProperty("value", "dune");
  });

  // #205 review: the router commits a navigation in a transition. A box read back from the address
  // showed its old text until then: a key typed meanwhile was lost, and the caret jumped to the end.
  describe("its search box, typed in as a browser types", () => {
    const nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    /** A key: the box's value changes, then an input event, with nothing flushed in between. */
    const typeKey = (input: HTMLInputElement, next: string, caret = next.length) => {
      nativeValue.call(input, next);
      input.setSelectionRange(caret, caret);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));

    it("keeps two keys typed before the page draws the first", async () => {
      renderApp();
      const library = await act(importLibrary);
      goTo(datasetPageHref(library.sourceId, { part: "records", table: { type: "kind", key: "Book" } }));
      const input = (await screen.findByRole("searchbox", {}, SLOW)) as HTMLInputElement;
      typeKey(input, "n");
      typeKey(input, `${input.value}o`);
      await settle();
      expect(input.value).toBe("no");
      await waitFor(() => expect(where()).toBe(`/workspace/datasets/${library.sourceId}?kind=Book&q=no`));
    });

    it("leaves the caret after a letter typed in the middle", async () => {
      renderApp();
      const library = await act(importLibrary);
      goTo(datasetPageHref(library.sourceId, { part: "records", table: { type: "kind", key: "Book" } }));
      const input = (await screen.findByRole("searchbox", {}, SLOW)) as HTMLInputElement;
      typeKey(input, "Dune");
      await settle();
      typeKey(input, "Duxne", 3);
      await settle();
      expect(input.value).toBe("Duxne");
      expect(input.selectionStart).toBe(3);
    });

    it("takes the search from the address when the address changes from outside", async () => {
      renderApp();
      const library = await act(importLibrary);
      const page = datasetPageHref(library.sourceId, { part: "records", table: { type: "kind", key: "Book" } });
      goTo(page);
      goTo(`${page}&q=dune`);
      const input = (await screen.findByRole("searchbox", {}, SLOW)) as HTMLInputElement;
      await waitFor(() => expect(input.value).toBe("dune"));
      // Typing replaces the address's entry, so Back leaves the search altogether.
      typeKey(input, "emma");
      await settle();
      expect(where()).toBe(`${page}&q=emma`);
      fireEvent.click(screen.getByRole("button", { name: "browser back" }));
      await waitFor(() => expect(where()).toBe(page));
      expect(input.value).toBe("");
      // A link that names another search.
      goTo(`${page}&q=novel`);
      await waitFor(() => expect(input.value).toBe("novel"));
      expect(grid().getAttribute("aria-label")).toBe("Book, 2 of 3 nodes");
    });
  });

  it("puts focus on its title when a link in the Scene leads there (the pane's Open in full)", async () => {
    renderApp();
    const library = await act(importLibrary);
    const page = datasetPageHref(library.sourceId, { part: "records" });
    goTo(page);
    await screen.findByRole("heading", { level: 1, name: /library/ }, SLOW);
    goTo("/scene");
    await waitFor(() => expect(where()).toBe("/scene"));
    // A link inside the Scene's layer had focus, as the pane's does.
    const inScene = document.createElement("a");
    inScene.href = page;
    sceneLayer().append(inScene);
    inScene.focus();
    goTo(page);
    const title = await screen.findByRole("heading", { level: 1, name: /library/ });
    await waitFor(() => expect(document.activeElement).toBe(title));
    inScene.remove();
  });

  it("selects and frames nothing once the person has gone back before the row was shown", async () => {
    const library = await importLibrary();
    const table = recordsTable(importedRecords(getImportedDataset(library.sourceId)!), { type: "kind", key: "Book" })!;
    const dune = table.rows.find((row) => row.name === "Dune")!;
    const outcome = await showRowInScene(dune, library.sourceId, { abandoned: () => true });
    expect(outcome.shown).toBe(false);
    expect(getSelectedNodeIds().size).toBe(0);
    expect(useInteractionHubStore.getState().dispatchIntent).not.toHaveBeenCalled();
  });

  it("shows a row in the Scene, and Back to its records returns to the same table, search and mark", async () => {
    renderApp();
    const library = await act(importLibrary);
    const page = `${datasetPageHref(library.sourceId, { part: "records", table: { type: "kind", key: "Book" } })}&q=novel`;
    goTo(page);
    await screen.findByRole("grid", {}, SLOW);

    // One click marks the row and offers the way; nothing happens in the Scene yet.
    fireEvent.click(rowOf("Emma"));
    expect(markedRows()).toEqual(["Emma"]);
    expect(getSelectedNodeIds().size).toBe(0);
    expect(where()).toBe(page);

    // Enter goes: the page gives way to the Scene, which selects the node as a click on it does.
    fireEvent.keyDown(grid(), { key: "Enter" });
    expect(where()).toBe("/scene");
    expect(sceneLayer().hasAttribute("inert")).toBe(false);
    await waitFor(() => expect([...getSelectedNodeIds()]).toEqual([`${library.sourceId}:b2`]));
    // And frames it, as a double click on it does.
    expect(vi.mocked(useInteractionHubStore.getState().dispatchIntent)).toHaveBeenCalledWith({
      type: "cameraFocus",
      mode: "manual",
      target: { type: "node", id: `${library.sourceId}:b2` },
    });
    // Its notice slot says what is shown and where it came from.
    const trip = within(sceneLayer()).getByRole("status");
    await waitFor(() =>
      expect(trip.textContent).toContain("Emma is selected and framed. It came from the Book table of library."),
    );
    const back = within(trip).getByRole("link", { name: "Back to its records" });
    await waitFor(() => expect(document.activeElement).toBe(back));

    fireEvent.click(back);
    expect(where()).toBe(page);
    expect(await screen.findByRole("grid", {}, SLOW)).toBeTruthy();
    expect(search()).toHaveProperty("value", "novel");
    expect(markedRows()).toEqual(["Emma"]);
    await waitFor(() => expect(document.activeElement).toBe(grid()));
    // The trip is over: the Scene says nothing of it any more.
    expect(useRecordsTripStore.getState().trip).toBeNull();
  });

  it("stays on the page and says why when the Scene cannot show the row", async () => {
    renderApp();
    const library = await act(importLibrary);
    goTo(datasetPageHref(library.sourceId, { part: "records" }));
    await screen.findByRole("grid", {}, SLOW);
    // The Scene has the node but does not show it, for no reason the table can name (a node not drawn
    // at all is brought in instead, #263).
    let dune = "";
    useGraphStore.getState().brain.graph.forEachNode((id, attrs) => {
      if (attrs.label === "Dune") dune = id;
    });
    act(() => useGraphStore.getState().brain.graph.setNodeAttribute(dune, "active", false));

    fireEvent.doubleClick(rowOf("Dune"));
    expect(where()).toBe(datasetPageHref(library.sourceId, { part: "records" }));
    await waitFor(() => expect(document.querySelector("[data-records-notice]")?.textContent).toBe("Dune is not in the Scene now."));
    expect(useRecordsTripStore.getState().trip).toBeNull();
  });

  it("shows a file over 64 KB a chunk at a time, and downloads it whole, written out again", async () => {
    // A made-up shelf of many books, well over 64 KB written out again.
    const shelf = {
      nodes: Array.from({ length: 1_500 }, (_, index) => ({ id: `b${index}`, label: `Book ${index}`, type: "Book", pages: 100 + index })),
      links: Array.from({ length: 1_499 }, (_, index) => ({ source: `b${index}`, target: `b${index + 1}`, relation: "next to" })),
    };
    const text = JSON.stringify(shelf, null, 2);
    expect(text.length).toBeGreaterThan(2 * 64 * 1024);
    renderApp();
    const big = await act(() => importGraphFile({ name: "shelf.json", text: JSON.stringify(shelf), bytes: 123_456 }));
    goTo(datasetPageHref(big.sourceId, { part: "files" }));

    const viewer = await screen.findByRole("region", { name: "shelf.json, written out again" }, SLOW);
    const card = viewer.closest<HTMLElement>("[data-file]")!;
    const shown = () => card.querySelector("[data-file-text]")!.textContent!;
    // Its size as dropped, and once the whole file is written out again, that size and its lines.
    await waitFor(() =>
      expect(card.querySelector("[data-file-sizes]")?.textContent).toBe(
        `121 KB as dropped · ${Math.round(text.length / 1024)} KB written out again · ${text.split("\n").length.toLocaleString("en-US")} lines`,
      ),
    );
    expect(card.querySelector("[data-file-shown]")?.textContent).toMatch(/^The first 64 KB of \d+ KB · lines 1 to [\d,]+ of [\d,]+$/);
    expect(shown().length).toBeLessThanOrEqual(64 * 1024);
    expect(text.startsWith(shown())).toBe(true);
    expect(shown().endsWith("\n")).toBe(true);

    fireEvent.click(within(card).getByRole("button", { name: "Show the next 64 KB" }));
    expect(shown().length).toBeGreaterThan(64 * 1024);
    expect(text.startsWith(shown())).toBe(true);
    expect(card.querySelector("[data-file-shown]")?.textContent).toMatch(/^The first 128 KB of /);

    // The download is the whole file, written out again with two spaces to a step, and the
    // address it was saved from is let go afterwards.
    const real = { create: Object.getOwnPropertyDescriptor(URL, "createObjectURL"), revoke: Object.getOwnPropertyDescriptor(URL, "revokeObjectURL") };
    const saved = vi.fn<(blob: Blob) => string>(() => "blob:shelf");
    const revoked = vi.fn<(url: string) => void>();
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: saved });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revoked });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      fireEvent.click(within(card).getByRole("button", { name: /Download the file/ }));
      await vi.waitFor(() => expect(click).toHaveBeenCalledTimes(1));
      expect(await saved.mock.calls[0]![0].text()).toBe(text);
      expect(click.mock.contexts[0]).toMatchObject({ download: "shelf.json" });
      expect(revoked).not.toHaveBeenCalled();
      vi.runOnlyPendingTimers();
      expect(revoked).toHaveBeenCalledWith("blob:shelf");
    } finally {
      vi.useRealTimers();
      click.mockRestore();
      for (const [name, descriptor] of [["createObjectURL", real.create], ["revokeObjectURL", real.revoke]] as const) {
        if (descriptor) Object.defineProperty(URL, name, descriptor);
        else Reflect.deleteProperty(URL, name);
      }
    }
  });

  it("shows its Mapping read only: a pick on the map lights up its sentence, and nothing in it corrects", async () => {
    renderApp();
    const library = await act(importLibrary);
    goTo(datasetPageHref(library.sourceId, { part: "mapping" }));
    const map = await screen.findByRole("figure", { name: "Blueprint of library" }, SLOW);

    const author = within(map).getByRole("button", { name: /^Author, 2/ });
    expect(author.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(author);
    expect(author.getAttribute("aria-pressed")).toBe("true");
    const sentences = document.querySelector<HTMLElement>("[data-mapping-sentences]")!;
    expect(within(sentences).getByRole("button", { name: /Author/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(map).getByRole("button", { name: /^wrote · 2/ }));
    expect(sentences.parentElement?.querySelector('li[data-relation="wrote"]')?.getAttribute("data-picked")).toBe("true");

    // Its chips are values: no menu opens from them, and none offers a correction.
    expect(document.querySelectorAll("[data-mapping-part] [data-chip]")).toHaveLength(0);
    expect(within(document.querySelector<HTMLElement>("[data-mapping-part]")!).queryByText("+ field")).toBeNull();
    const toPanel = screen.getByRole("link", { name: "Open the Mapping panel in the Scene" });
    expect(toPanel.getAttribute("href")).toBe("/scene");
    fireEvent.click(toPanel);
    expect(where()).toBe("/scene");
  });

  it("switches to another Dataset's page on the same part, and back to the overview", async () => {
    renderApp();
    const library = await act(importLibrary);
    const garden = await act(importGarden);
    goTo(datasetPageHref(library.sourceId, { part: "mapping" }));
    const trigger = await screen.findByRole("button", { name: "Switch Dataset" });

    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: "mouse" });
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitemradio", { name: /library/ }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: /garden/ }));
    expect(where()).toBe(`/workspace/datasets/${garden.sourceId}/mapping`);
    expect(await screen.findByRole("heading", { level: 1, name: /garden/ })).toBeTruthy();

    fireEvent.pointerDown(screen.getByRole("button", { name: "Switch Dataset" }), { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "Workspace overview" }));
    expect(where()).toBe("/workspace");
  });

  it("says Not in this Workspace for a Dataset the Scene does not have, with the way back to the overview", async () => {
    renderApp();
    await act(importLibrary);
    goTo(datasetPageHref("gearbox", { part: "files" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Not in this Workspace" })).toBeTruthy();
    const card = screen.getByRole("heading", { level: 2, name: "No Dataset “gearbox” is in the Scene" }).parentElement!;
    expect(within(card).getByText(/Dropped files do not survive a reload/)).toBeTruthy();
    expect(within(card).getByRole("link", { name: "Open the Workspace overview" }).getAttribute("href")).toBe("/workspace");
    expect(within(card).getByRole("link", { name: "Back to the Scene" }).getAttribute("href")).toBe("/scene");
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("gives a live Dataset its Records and its Shape so far, and no Files", async () => {
    renderApp();
    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
    await act(() =>
      useGraphStore.getState().ingest(
        {
          nodes: [
            { id: "wd:Q7259", label: "Ada Lovelace", type: "human" },
            { id: "wd:Q84", label: "London", type: "city" },
          ],
          links: [{ id: "wd:Q7259-P19-Q84", source: "wd:Q7259", target: "wd:Q84", type: "place of birth" }],
        },
        { sourceId: "wd-1:lookup" },
      ),
    );
    goTo(datasetPageHref("wd-1", { part: "files" }));

    // No Files: its address goes to Records.
    expect(await screen.findByRole("grid", {}, SLOW)).toBeTruthy();
    expect(where()).toBe("/workspace/datasets/wd-1");
    expect(screen.getAllByRole("tab").map((entry) => entry.textContent)).toEqual(["Records2", "Shape so far"]);
    expect(screen.getByText(/This is what was fetched so far: 2 nodes and 1 link/)).toBeTruthy();
    expect(grid().getAttribute("aria-label")).toBe("human, 1 node so far");
    // No column says which Query brought a row in.
    expect(within(grid()).queryByRole("columnheader", { name: /brought/i })).toBeNull();

    pick(/Shape so far/);
    expect(where()).toBe("/workspace/datasets/wd-1/mapping");
    expect(screen.getByRole("figure", { name: "Blueprint of Wikidata, so far" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Open the Mapping panel in the Scene" })).toBeNull();
  });
});
