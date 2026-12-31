// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastSuccess = vi.hoisted(() => vi.fn());
const toastNotice = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({
  toast: Object.assign(toastNotice, { success: toastSuccess, error: vi.fn(), warning: vi.fn(), loading: vi.fn() }),
}));

const auth = vi.hoisted(() => ({ session: null as { isStub: boolean } | null }));
const saveNew = vi.hoisted(() => vi.fn());
vi.mock("@/shared/auth/AuthProvider", () => ({ useAuth: () => ({ session: auth.session }) }));
vi.mock("@/features/scene/saved/saveWorkspace", () => ({ saveNewWorkspace: saveNew, saveOverWorkspace: vi.fn() }));

import { WorkspaceOverview } from "./WorkspaceOverview";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { DatasetDetails } from "@/features/datasets/drawer/DatasetDetails";
import { useDatasetRows } from "@/features/datasets/drawer/datasetRows";
import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { importGraphFile, importGraphFromFile, type ImportedGraph } from "@/features/datasets/model/importGraph";
import { useDockStore } from "@/features/scene/dock/dockStore";
import { setLineEnabled } from "@/features/scene/query-explorer/registry/queryLineCommands";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { queryClient } from "@/shared/api/queryClient";

/**
 * The Workspace overview over a live Scene (#204): it reads the Scene's own stores, so these put a
 * Dataset in the Scene the way the app does (an import, a fetch) and read the page.
 */

/** A small graph of the shape Graphify writes, so the Graphify Connector's Ready mapping reads it. */
const GRAPH_JSON = JSON.stringify({
  nodes: [
    { id: "a", label: "Alpha", file_type: "code", community: 0, community_name: "Core" },
    { id: "b", label: "Beta", file_type: "code", community: 0, community_name: "Core" },
    { id: "c", label: "Notes", file_type: "document", community: 1, community_name: "Docs" },
  ],
  links: [
    { source: "a", target: "b", relation: "calls", confidence: "EXTRACTED" },
    { source: "c", target: "a", relation: "references", confidence: "EXTRACTED" },
  ],
});

const importTiny = (): Promise<ImportedGraph> => importGraphFile({ name: "tiny.graph.json", text: GRAPH_JSON });

/** A live Dataset with two nodes in the Scene, as a Wikidata lookup leaves them. */
const addWikidata = async () => {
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
};

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;

/** What the Datasets drawer's pane says of one Dataset (`DatasetDetails`), beside the page. */
const DrawerPane = ({ sourceId }: { sourceId: string }) => {
  const row = useDatasetRows().find((candidate) => candidate.sourceId === sourceId);
  return row ? (
    <div data-testid={`pane-${sourceId}`}>
      <DatasetDetails id={`details-${sourceId}`} row={row} />
    </div>
  ) : null;
};

const chips = (within_: HTMLElement): (string | undefined)[] =>
  within(within(within_).getByRole("list", { name: "What it can do" }))
    .getAllByRole("listitem")
    .map((item) => item.textContent?.trim());

/**
 * The page at /workspace, under a layout that says a Scene is open behind it, and (for a shared
 * Scene) the address that Scene was last shown on.
 */
const renderPage = ({ scenePath }: { scenePath?: string } = {}) =>
  render(
    <MemoryRouter initialEntries={["/workspace"]}>
      <Routes>
        <Route element={<Outlet context={{ sceneOpen: true, scenePath }} />}>
          <Route path="/workspace" element={<WorkspaceOverview />} />
          <Route path="/scene" element={<p>The Scene</p>} />
          <Route path="/shared/:slug" element={<p>The shared Scene</p>} />
        </Route>
      </Routes>
      <Where />
    </MemoryRouter>,
  );

const where = () => screen.getByTestId("where").textContent;
/** The layout shows the Scene again once its route is back (`AppShell`). */
const sceneShows = () => act(() => useSceneSessionStore.getState().showScene());
const figures = () =>
  within(screen.getByRole("list", { name: "This Workspace in numbers" }))
    .getAllByRole("listitem")
    .map((item) => item.textContent);
const card = (name: string) => screen.getByRole("group", { name });

/** Before the dock is ready an open waits in `pending`, which is what the Queries case reads. */
const resetDock = () => useDockStore.setState({ api: null, panels: [], openPanelIds: [], visiblePanelIds: [], pending: [] });

/** A file drag as the browser delivers it: `types` includes "Files". */
const fileDragEvent = (type: string, files: File[] = []) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], files, dropEffect: "none" } });
  return event;
};

beforeEach(() => {
  toastSuccess.mockReset();
  toastNotice.mockReset();
  auth.session = null;
  saveNew.mockReset();
  vi.stubEnv("VITE_PLAN", "pro");
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  useSequenceStore.getState().setSequences([]);
  useSequenceStore.getState().setTimelineCollapsed(false);
  useDatasetsDrawerStore.setState({ open: false, face: "scene", openedSourceId: null, openedEntryId: null });
  useSceneSessionStore.getState().setSavedWorkspace(null);
  resetDock();
  // A Scene is open, and parked behind the page.
  useSceneSessionStore.setState({ sceneOpen: true, sceneVisible: false });
  queryClient.clear();
});

afterEach(cleanup);

describe("WorkspaceOverview (#204)", () => {
  it("is a Workbench page named after the Workspace, with Back to the Scene and the sentence on what is kept", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Workspace" })).toBeTruthy();
    expect(screen.queryByText(/Everything in the Scene/)).toBeNull();
    expect(screen.getByRole("link", { name: "Back to the Scene" }).getAttribute("href")).toBe("/scene");
    expect(document.title).toBe("Workspace · Semantra");
  });

  it("offers Save on the free plan, with no word of Pro", () => {
    vi.stubEnv("VITE_PLAN", "");
    renderPage();
    expect(screen.getByRole("button", { name: "Save Workspace" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\bPro\b/);
  });

  // Same Save as the Workspace menu's: signed out it is the dialog that offers Sign in.
  it("opens the Save dialog from Save Workspace, offering Sign in when signed out", () => {
    renderPage();
    const save = screen.getByRole("button", { name: "Save Workspace" });
    expect(save.getAttribute("aria-disabled")).toBeNull();
    expect(save.textContent).not.toContain("Pro");
    fireEvent.click(save);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/login");
    expect(toastNotice).not.toHaveBeenCalled();
  });

  it("asks for a name and saves when signed in", async () => {
    auth.session = { isStub: false };
    saveNew.mockResolvedValue({ id: "ws-1", name: "Mine" });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Save Workspace" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Mine" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveNew).toHaveBeenCalledWith("Mine"));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Saved "Mine".'));
  });

  it("says a Scene with nothing in it has no Datasets yet, omits zero counts, and still offers Add data and the note", () => {
    renderPage();
    expect(screen.queryByRole("list", { name: "This Workspace in numbers" })).toBeNull();
    expect(screen.queryByText(/0 Timelines/)).toBeNull();
    expect(screen.queryByText(/0 Queries/)).toBeNull();
    expect(screen.getByText("No Datasets yet. Add data below, or in the Scene.")).toBeTruthy();
    expect(screen.queryAllByRole("group")).toHaveLength(0);
    expect(screen.getByText(/Drop files here, or anywhere on the Scene/)).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Kept in this browser, until you reload" })).toBeTruthy();
  });

  it("omits zero counts on the summary line while showing non-zero counts", async () => {
    await act(() => importTiny());
    renderPage();
    expect(figures()).toEqual(["1 Dataset", "3 nodes", "2 links", "1 Query"]);
    expect(screen.queryByText(/Timeline/)).toBeNull();
  });

  it("counts the Datasets, what they have in the Scene, the Queries and the Timelines", async () => {
    await act(() => importTiny());
    await addWikidata();
    act(() => useSequenceStore.getState().setSequences([{ id: "s1", title: "Walk", blocks: [{ id: "b1", enables: [] }] }]));
    renderPage();
    expect(figures()).toEqual(["2 Datasets", "5 nodes", "3 links", "1 Query", "1 Timeline"]);
    expect(screen.getByText("2 in the Scene")).toBeTruthy();
  });

  it("gives an imported Dataset a card: its Blueprint, what read it, its file, its counts and its Capabilities", async () => {
    await act(() => importTiny());
    renderPage();
    const tiny = card("tiny");
    expect(within(tiny).getByRole("figure", { name: "Blueprint of tiny" })).toBeTruthy();
    expect(within(tiny).getByText("Blueprint")).toBeTruthy();
    expect(within(tiny).getByText("Imported")).toBeTruthy();
    expect(tiny.querySelector("[data-read-by]")?.textContent).toBe("Read withGraphifyOfficial");
    expect(within(within(tiny).getByRole("list", { name: "Files" })).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "tiny.graph.json",
    ]);
    expect(tiny.querySelector("[data-counts]")?.textContent).toBe("3 nodes · 2 links · 2 kinds · 2 relations");
    expect(
      within(within(tiny).getByRole("list", { name: "What it can do" })).getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual(["Load", "Search", "Expand", "Path", "Match"]);
    // Its kinds with their counts, and its relations, for a screen reader.
    expect(within(within(tiny).getByRole("list", { name: "Kinds" })).getAllByRole("listitem").map((item) => item.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining("code, 2"), expect.stringContaining("document, 1")]),
    );
    expect(within(tiny).getByRole("list", { name: "Relations" }).textContent).toContain("calls · 1");
  });

  it("shows the same Capability chips as the Datasets drawer's pane, for an imported and for a live Dataset", async () => {
    const tiny = await act(() => importTiny());
    await addWikidata();
    render(
      <MemoryRouter initialEntries={["/workspace"]}>
        <Routes>
          <Route element={<Outlet context={{ sceneOpen: true }} />}>
            <Route path="/workspace" element={<WorkspaceOverview />} />
          </Route>
        </Routes>
        <DrawerPane sourceId={tiny.sourceId} />
        <DrawerPane sourceId="wd-1" />
      </MemoryRouter>,
    );
    const onCard = { tiny: chips(card("tiny")), wikidata: chips(card("Wikidata")) };
    expect(onCard.tiny).toEqual(chips(screen.getByTestId(`pane-${tiny.sourceId}`)));
    expect(onCard.wikidata).toEqual(chips(screen.getByTestId("pane-wd-1")));
    // And they are not one list said twice: a file's Dataset has no Similar, Wikidata has.
    expect(onCard.tiny).not.toContain("Similar");
    expect(onCard.wikidata).toContain("Similar");
  });

  it("says each file's size as dropped on its chip", async () => {
    const file = new File([GRAPH_JSON], "tiny.graph.json", { type: "application/json" });
    await act(() => importGraphFromFile(file));
    renderPage();
    const size = card("tiny").querySelector("[data-file-size]")?.textContent;
    expect(file.size).toBe(GRAPH_JSON.length);
    expect(size).toBe(`${file.size} B`);
    expect(within(within(card("tiny")).getByRole("list", { name: "Files" })).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      `tiny.graph.json${size}`,
    ]);
  });

  it("gives a live Dataset a card that says so far, fetched, and no files", async () => {
    await addWikidata();
    renderPage();
    const wikidata = card("Wikidata");
    expect(within(wikidata).getByRole("figure", { name: "Blueprint of Wikidata, so far" })).toBeTruthy();
    expect(within(wikidata).getByText("Blueprint, so far")).toBeTruthy();
    expect(within(wikidata).getByText("Live")).toBeTruthy();
    expect(wikidata.querySelector("[data-read-by]")?.textContent).toBe("Fetched byWikidataOfficial");
    expect(within(wikidata).getByText("No files. It is fetched.")).toBeTruthy();
    expect(within(wikidata).queryByRole("list", { name: "Files" })).toBeNull();
    expect(wikidata.querySelector("[data-counts]")?.textContent).toBe("2 nodes · 1 link · 2 kinds · 1 relation · so far");
    expect(within(wikidata).getByRole("list", { name: "Relations" }).textContent).toContain("place of birth · 1");
  });

  it("says a live Dataset with nothing fetched has nothing yet", () => {
    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
    renderPage();
    const wikidata = card("Wikidata");
    expect(within(wikidata).getByText("Nothing fetched yet.")).toBeTruthy();
    expect(wikidata.querySelector("[data-counts]")?.textContent).toBe("0 nodes · 0 links · 0 kinds · 0 relations · so far");
  });

  it("says a Dataset hidden with its eye is hidden, on its card and in the strip, and counts none of its nodes", async () => {
    const tiny = await act(() => importTiny());
    const load = useNamedQueryStore
      .getState()
      .queries.find((query) => query.producer.kind === "remote" && query.producer.plan.sourceId === tiny.sourceId)!;
    // As the drawer's eye does it.
    await act(async () => setLineEnabled(load, false));
    await waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBe(0));
    renderPage();

    expect(figures()).toEqual(["1 Dataset (1 hidden)", "1 Query"]);
    expect(screen.getByText("0 in the Scene")).toBeTruthy();
    const hidden = card("tiny");
    expect(hidden.querySelector("[data-hidden-tag]")?.textContent).toContain("Hidden");
    // Its own counts, which the strip leaves out, and the card says why.
    expect(hidden.querySelector("[data-counts]")?.textContent).toBe("3 nodes · 2 links · 2 kinds · 2 relations · none in the Scene");
  });

  it("links each card to its Dataset's page: its name, its parts, and each kind and relation on its Blueprint (#205)", async () => {
    const tiny = await act(() => importTiny());
    await addWikidata();
    renderPage();
    const page = `/workspace/datasets/${tiny.sourceId}`;
    const imported = card("tiny");
    const hrefOf = (within_: HTMLElement, name: string | RegExp) => within(within_).getByRole("link", { name }).getAttribute("href");
    expect(hrefOf(imported, "tiny")).toBe(page);
    expect(hrefOf(imported, "Records")).toBe(page);
    expect(hrefOf(imported, "Files")).toBe(`${page}/files`);
    expect(hrefOf(imported, "Mapping")).toBe(`${page}/mapping`);
    // A kind opens its nodes and a relation its links; nothing on the face is a button.
    const face = within(imported).getByRole("figure");
    expect(hrefOf(face, /^code, 2/)).toBe(`${page}?kind=code`);
    expect(hrefOf(face, /^calls · 1/)).toBe(`${page}?relation=calls`);
    expect(within(face).queryAllByRole("button")).toHaveLength(0);

    // A live Dataset has no Files: its shape so far is its Mapping part.
    const live = card("Wikidata");
    expect(hrefOf(live, "Records")).toBe("/workspace/datasets/wd-1");
    expect(hrefOf(live, "Shape so far")).toBe("/workspace/datasets/wd-1/mapping");
    expect(within(live).queryByRole("link", { name: "Files" })).toBeNull();
  });

  it("says a kind can be picked on a Blueprint, only with a Dataset to pick on (#205)", async () => {
    renderPage();
    // Nothing to pick on yet.
    expect(screen.queryByText(/Pick a kind on a Blueprint/)).toBeNull();
    cleanup();

    await act(() => importTiny());
    renderPage();
    expect(screen.getByText("Pick a kind on a Blueprint to open its nodes, or a relation to open its links.")).toBeTruthy();
  });

  // #204 review, 10: a page over a shared Scene goes back to that Scene's own address.
  it("sends every way back to the address the Scene was last shown on, a shared Scene's included", async () => {
    await act(() => importTiny());
    act(() => useSequenceStore.getState().setSequences([{ id: "s1", title: "Walk", blocks: [{ id: "b1", enables: [] }] }]));
    renderPage({ scenePath: "/shared/abc123" });
    const waysBack = [
      screen.getByRole("link", { name: "Back to the Scene" }),
      screen.getByRole("link", { name: "Semantra" }),
      screen.getByRole("link", { name: /1 Query/ }),
      screen.getByRole("link", { name: /1 Timeline/ }),
      within(card("tiny")).getByRole("link", { name: "Open tiny in the Scene's Datasets" }),
      screen.getByRole("link", { name: "See what can be added" }),
    ];
    expect(waysBack.map((link) => link.getAttribute("href"))).toEqual(waysBack.map(() => "/shared/abc123"));
    fireEvent.click(waysBack[0]!);
    expect(where()).toBe("/shared/abc123");
  });

  it("goes back to the Scene with the Datasets drawer on the Dataset whose Open is pressed", async () => {
    const tiny = await act(() => importTiny());
    renderPage();
    const open = within(card("tiny")).getByRole("link", { name: "Open tiny in the Scene's Datasets" });
    expect(open.textContent).toBe("Open");
    expect(open.getAttribute("href")).toBe("/scene");
    fireEvent.click(open);
    expect(where()).toBe("/scene");
    // Not while the Scene is still parked: the drawer opens where it can take the keyboard.
    expect(useDatasetsDrawerStore.getState().open).toBe(false);
    sceneShows();
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ open: true, openedSourceId: tiny.sourceId });
  });

  it("leaves this tab's Scene alone when Open is opened in another tab", async () => {
    await act(() => importTiny());
    renderPage();
    fireEvent.click(within(card("tiny")).getByRole("link", { name: "Open tiny in the Scene's Datasets" }), { metaKey: true });
    sceneShows();
    expect(useDatasetsDrawerStore.getState().open).toBe(false);
  });

  // Ticket 073: the query bar is gone; the Queries figure opens the Scene Queries Panel.
  it("goes back to the Scene with the Scene Queries Panel open from the Queries figure", async () => {
    await act(() => importTiny());
    useDockStore.setState({ pending: [] });
    renderPage();
    fireEvent.click(screen.getByRole("link", { name: /1 Query/ }));
    expect(where()).toBe("/scene");
    // The Panel opens once the Scene shows, as everything else the page opens there does.
    expect(useDockStore.getState().pending).toEqual([]);
    sceneShows();
    expect(useDockStore.getState().pending).toEqual(["hierarchy-explorer"]);
  });

  it("goes back to the Scene with the Timeline Panel open from the Timelines figure, as the strip's button opens it", () => {
    act(() => useSequenceStore.getState().setSequences([{ id: "s1", title: "Walk", blocks: [{ id: "b1", enables: [] }] }]));
    renderPage();
    fireEvent.click(screen.getByRole("link", { name: /1 Timeline/ }));
    expect(where()).toBe("/scene");
    const opened = () => useDockStore.getState().pending.includes("timeline");
    // The Panel is opened once the Scene shows, as it is from the strip.
    expect(opened()).toBe(false);
    sceneShows();
    expect(opened()).toBe(true);
  });

  it("opens only what was pressed last, when two ways back are pressed before the Scene shows", async () => {
    const tiny = await act(() => importTiny());
    act(() => useSequenceStore.getState().setSequences([{ id: "s1", title: "Walk", blocks: [{ id: "b1", enables: [] }] }]));
    useDockStore.setState({ pending: [] });
    const { unmount } = renderPage();
    fireEvent.click(screen.getByRole("link", { name: /1 Timeline/ }));
    unmount();
    renderPage();
    fireEvent.click(within(card("tiny")).getByRole("link", { name: "Open tiny in the Scene's Datasets" }));
    sceneShows();
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ open: true, openedSourceId: tiny.sourceId });
    expect(useDockStore.getState().pending).not.toContain("timeline");
  });

  // #223: each of the four opens the Panel it names, starting with every Panel and the drawer shut.
  // The link's address is the bare Scene; only the click opens the Panel, so a middle click or a
  // copied link lands on the Scene with nothing open (the Scene reads no Panel from its address).
  it("opens the Panel each figure and link names, with every Panel closed before the click (#223)", async () => {
    const tiny = await act(() => importTiny());
    act(() => useSequenceStore.getState().setSequences([{ id: "s1", title: "Walk", blocks: [{ id: "b1", enables: [] }] }]));
    const allClosed = () => {
      resetDock();
      useDatasetsDrawerStore.setState({ open: false, face: "scene", openedSourceId: null, openedEntryId: null });
      useSceneSessionStore.setState({ sceneOpen: true, sceneVisible: false });
    };
    const cases: { link: () => HTMLElement; opened: () => boolean }[] = [
      {
        link: () => screen.getByRole("link", { name: /1 Query/ }),
        opened: () => useDockStore.getState().pending.includes("hierarchy-explorer"),
      },
      {
        link: () => screen.getByRole("link", { name: /1 Timeline/ }),
        opened: () => useDockStore.getState().pending.includes("timeline"),
      },
      {
        link: () => within(card("tiny")).getByRole("link", { name: "Open tiny in the Scene's Datasets" }),
        opened: () => {
          const drawer = useDatasetsDrawerStore.getState();
          return drawer.open && drawer.face === "scene" && drawer.openedSourceId === tiny.sourceId;
        },
      },
      {
        link: () => screen.getByRole("link", { name: "See what can be added" }),
        opened: () => {
          const drawer = useDatasetsDrawerStore.getState();
          return drawer.open && drawer.face === "library";
        },
      },
    ];
    for (const { link, opened } of cases) {
      allClosed();
      const { unmount } = renderPage();
      const anchor = link();
      expect(anchor.getAttribute("href")).toBe("/scene");
      // A middle click opens the link elsewhere and leaves this tab's Scene as it is.
      fireEvent.click(anchor, { button: 1 });
      sceneShows();
      expect(opened()).toBe(false);
      unmount();

      allClosed();
      renderPage();
      fireEvent.click(link());
      expect(where()).toBe("/scene");
      expect(opened()).toBe(false);
      sceneShows();
      expect(opened()).toBe(true);
      cleanup();
    }
  });

  it("never lists a Query or a Timeline on the page", async () => {
    await act(() => importTiny());
    act(() => useSequenceStore.getState().setSequences([{ id: "s1", title: "A walk through it", blocks: [{ id: "b1", enables: [] }] }]));
    renderPage();
    const query = useNamedQueryStore.getState().queries.find((entry) => entry.producer.kind === "remote");
    expect(query?.label).toBeTruthy();
    expect(screen.queryByText(query!.label!)).toBeNull();
    expect(screen.queryByText("A walk through it")).toBeNull();
  });

  it("reads files dropped on the page through the Scene's own import, and the new Dataset joins the cards", async () => {
    const { container } = renderPage();
    const zone = container.querySelector<HTMLElement>("[data-add-data]")!;
    expect(screen.queryAllByRole("group")).toHaveLength(0);

    await act(async () => {
      zone.dispatchEvent(fileDragEvent("dragenter"));
    });
    expect(zone.getAttribute("data-drop-hot")).toBe("true");
    await act(async () => {
      zone.dispatchEvent(fileDragEvent("drop", [new File([GRAPH_JSON], "tiny.graph.json", { type: "application/json" })]));
    });

    await waitFor(() => expect(card("tiny")).toBeTruthy());
    expect(zone.getAttribute("data-drop-hot")).toBeNull();
    expect(where()).toBe("/workspace");
    // Through queries, as a drop on the Scene: its load Query is one of the Workspace's.
    expect(
      useNamedQueryStore.getState().queries.some(
        (query) => query.producer.kind === "remote" && query.producer.plan.sourceName === "tiny",
      ),
    ).toBe(true);
    // The card is the page's own message: no success toast (130).
    expect(toastSuccess).not.toHaveBeenCalled();
    // The page does not open the drawer: the Dataset shows where the person is.
    expect(useDatasetsDrawerStore.getState().open).toBe(false);
  });

  it("offers the file picker on the Add data card, for a phone or a keyboard, through the same import", async () => {
    const { container } = renderPage();
    const zone = container.querySelector<HTMLElement>("[data-add-data]")!;
    expect(within(zone).getByRole("button", { name: "Import a graph file" })).toBeTruthy();
    // The sample stays with the Connector that reads it, in the library.
    expect(within(zone).queryByRole("button", { name: /Try a sample graph/ })).toBeNull();

    const picker = zone.querySelector<HTMLInputElement>("[data-graph-file-input]")!;
    const file = new File([GRAPH_JSON], "tiny.graph.json", { type: "application/json" });
    await act(async () => {
      fireEvent.change(picker, { target: { files: [file] } });
    });

    await waitFor(() => expect(card("tiny")).toBeTruthy());
    expect(card("tiny").querySelector("[data-file-size]")?.textContent).toBe(`${file.size} B`);
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(useDatasetsDrawerStore.getState().open).toBe(false);
    expect(where()).toBe("/workspace");
  });

  it('goes back to the Scene with the Datasets drawer on its Library from "See what can be added"', () => {
    const { container } = renderPage();
    const link = within(container.querySelector<HTMLElement>("[data-add-data]")!).getByRole("link", { name: "See what can be added" });
    expect(link.getAttribute("href")).toBe("/scene");
    fireEvent.click(link);
    expect(where()).toBe("/scene");
    expect(useDatasetsDrawerStore.getState().open).toBe(false);
    sceneShows();
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ open: true, face: "library" });
  });

  it("says why a dropped file could not be read, in the Add data card", async () => {
    const { container } = renderPage();
    const zone = container.querySelector<HTMLElement>("[data-add-data]")!;
    await act(async () => {
      zone.dispatchEvent(fileDragEvent("drop", [new File(["{ not json"], "broken.json", { type: "application/json" })]));
    });
    const alert = await within(zone).findByRole("alert");
    expect(alert.textContent).toContain('Couldn\'t import "broken.json".');
    expect(screen.queryAllByRole("group")).toHaveLength(0);
  });

  it("says what is kept, with no link to a Pricing page that does not exist yet", () => {
    renderPage();
    const note = screen.getByRole("region", { name: "Kept in this browser, until you reload" });
    expect(note.textContent).toContain(
      "Nothing here is saved. Reload the tab and the files you dropped are gone, with their Datasets. Only the bundled sample comes back on its own. Save it to open it on any device.",
    );
    expect(within(note).queryAllByRole("link")).toHaveLength(0);
  });
});
