// @vitest-environment jsdom
import { act, cleanup, fireEvent, render as renderBare, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastSuccess = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: toastSuccess, error: toastError, warning: vi.fn(), loading: vi.fn() }),
}));

// The real re-read, watched: a drop onto a row stacks through it and nothing else.
vi.mock("@/features/datasets/model/rereadDataset", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/datasets/model/rereadDataset")>();
  return { ...actual, rereadImportedDataset: vi.fn(actual.rereadImportedDataset) };
});

import { useDatasetsDrawerStore } from "./datasetsDrawerStore";

// The host vault's Dataset id is module state of its sync; a test names it here.
vi.mock("@/features/host-vault/hostVaultSync", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/host-vault/hostVaultSync")>();
  return { ...actual, hostVaultDatasetId: vi.fn(actual.hostVaultDatasetId) };
});

import { useGraphStore } from "@/entities/brain/store";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { DatasetsFaces } from "@/features/datasets/drawer/__fixtures__/DatasetsFaces";
import { asDroppedFile, bikeLiaison, bikeMetadata } from "@/features/datasets/model/__fixtures__/toyBike";
import { importGraphFile, importGraphFiles, type ImportedGraph } from "@/features/datasets/model/importGraph";
import { rereadImportedDataset } from "@/features/datasets/model/rereadDataset";
import { SceneDatasetDropTarget } from "@/features/datasets/ui/SceneDatasetDropTarget";
import { hostVaultDatasetId } from "@/features/host-vault/hostVaultSync";
import { __resetQueryHistoryForTest, undo } from "@/features/interaction/state/queryHistoryStore";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { queryClient } from "@/shared/api/queryClient";

// The Datasets face sits under the app's router: it carries a link to the Workspace overview (#204).
const render = (ui: ReactElement) => renderBare(ui, { wrapper: MemoryRouter });

const graphJson = (prefix: string) =>
  JSON.stringify({
    nodes: [
      { id: `${prefix}-a`, label: "Alpha", file_type: "code" },
      { id: `${prefix}-b`, label: "Beta", file_type: "code" },
    ],
    links: [{ source: `${prefix}-a`, target: `${prefix}-b`, relation: "calls", confidence: "EXTRACTED" }],
  });

const importEngine = (): Promise<ImportedGraph> => importGraphFile({ name: "engine.json", text: graphJson("e") });

const loadQueryOf = (sourceId: string) =>
  useNamedQueryStore
    .getState()
    .queries.find(
      (query) =>
        query.producer.kind === "remote" &&
        query.producer.plan.sourceId === sourceId &&
        query.producer.plan.operation.kind === "load",
    );

/** Open the Datasets face, as the drawer store asks the docked layout to. */
const openDrawer = () => act(() => useDatasetsDrawerStore.getState().setOpen(true));

/** The face's pane: a region in the face's place (a Panel's pane is a push), named for what it shows. */
const paneOf = (name: string) => within(screen.getByRole("region", { name: `${name}, in the Scene` }));
/** Any Dataset's pane, open in the face's place. */
const anyPane = () => screen.queryByRole("region", { name: /, in the Scene$/ });
/** Back from a pane to the face's list, as its Back button does. */
const back = () => fireEvent.click(screen.getByRole("button", { name: /^Back to / }));

/** The row whose name button reads `name`. */
const rowNamed = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name} `) }).closest("[data-dataset-row]")!;

/** A file drag event as the browser delivers it: `types` includes "Files". */
const fileDrag = (type: string, files: File[] = []) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], files, dropEffect: "none" } });
  return event;
};

/** A file drop as the browser delivers it. */
const fileDrop = (files: File[]) => fileDrag("drop", files);

/** Drag files over an element, then drop them there, as the browser does. */
const dropOn = async (element: Element, files: File[]) => {
  await act(async () => {
    element.dispatchEvent(fileDrag("dragenter"));
    element.dispatchEvent(fileDrag("dragover"));
    element.dispatchEvent(fileDrop(files));
  });
};

/** A dropped `File` holding one of the toy bike's files. */
const bikeFile = (file = bikeMetadata()): File =>
  new File([asDroppedFile(file).text], file.name, { type: "application/json" });

/** Import the toy bike's liaison file alone, as a drop does. */
const importLiaison = async (): Promise<ImportedGraph> => (await importGraphFiles([asDroppedFile(bikeLiaison())]))[0]!;

const remoteQueryCount = () => useNamedQueryStore.getState().queries.filter((query) => query.producer.kind === "remote").length;

beforeEach(() => {
  toastSuccess.mockReset();
  toastError.mockReset();
  vi.mocked(hostVaultDatasetId).mockReset().mockReturnValue(null);
  vi.mocked(rereadImportedDataset).mockClear();
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  __resetQueryHistoryForTest();
  queryClient.clear();
  useSceneSessionStore.getState().showScene();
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

describe("the Datasets face (#88), as its Panel shows it", () => {
  it("lists a row per Dataset, with what read it and its counts", async () => {
    const engine = await importEngine();
    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
    render(<DatasetsFaces />);
    openDrawer();

    const drawer = screen.getByRole("region", { name: "Datasets" });
    // A row per Dataset attached, with or without nodes in the Scene.
    const rows = within(drawer).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText(engine.sourceName)).toBeTruthy();
    // Nothing fit the engine's file, so it was read as the data suggests.
    expect(within(rows[0]!).getByText("Read as the data suggests · 1 file · 2 nodes")).toBeTruthy();
    expect(within(rows[1]!).getByText("Wikidata")).toBeTruthy();
    expect(within(rows[1]!).getByText("Live · 0 nodes")).toBeTruthy();
    // Wikidata reached no load Query here, so there is nothing for an eye to switch.
    expect(within(rows[1]!).queryByRole("button", { name: /Hide|Show/ })).toBeNull();
  });

  it("switches a Dataset's load Query with its eye, and fades the hidden row", async () => {
    const engine = await importEngine();
    render(<DatasetsFaces />);
    openDrawer();

    const hide = screen.getByRole("button", { name: `Hide ${engine.sourceName}` });
    expect(hide.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(hide);

    await waitFor(() => expect(loadQueryOf(engine.sourceId)?.enabled).toBe(false));
    const show = await screen.findByRole("button", { name: `Show ${engine.sourceName}` });
    expect(show.getAttribute("aria-pressed")).toBe("false");
    expect(rowNamed(engine.sourceName).getAttribute("data-hidden")).toBe("true");
    await waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBe(0));

    fireEvent.click(show);
    await waitFor(() => expect(loadQueryOf(engine.sourceId)?.enabled).toBe(true));
    await waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBe(2));
  });

  it("removes a Dataset from the Scene with its row's Remove: its nodes and load Query go, and Cmd-Z brings them back (093)", async () => {
    const engine = await importEngine();
    // Wikidata stays attached, as the Scene keeps it: a Scene whose last source goes starts over, history and all.
    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
    render(<DatasetsFaces />);
    openDrawer();
    await waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBe(2));
    // The step the import itself was is closed before the removal opens its own.
    await act(async () => undefined);

    fireEvent.click(screen.getByRole("button", { name: `Remove ${engine.sourceName} from the Scene` }));

    await waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBe(0));
    expect(loadQueryOf(engine.sourceId)).toBeUndefined();
    expect(screen.queryByRole("button", { name: new RegExp(`^${engine.sourceName} `) })).toBeNull();
    // Wikidata has no load Query and no files: nothing there for a Remove to take out.
    expect(screen.queryByRole("button", { name: /^Remove Wikidata/ })).toBeNull();

    await act(async () => {
      await undo();
    });
    await waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBe(2));
    expect(loadQueryOf(engine.sourceId)).toBeTruthy();
    expect(screen.getByRole("button", { name: new RegExp(`^${engine.sourceName} `) })).toBeTruthy();

    // What undo brought back leaves again just the same: no node stays that no row accounts for.
    fireEvent.click(screen.getByRole("button", { name: `Remove ${engine.sourceName} from the Scene` }));
    await waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBe(0));
    expect(loadQueryOf(engine.sourceId)).toBeUndefined();
  });

  it("offers the same Remove at the end of a Dataset's pane, and closes the pane with the Dataset", async () => {
    const engine = await importEngine();
    render(<DatasetsFaces />);
    openDrawer();
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${engine.sourceName} `) }));

    const pane = paneOf(engine.sourceName);
    fireEvent.click(pane.getByRole("button", { name: "Remove from the Scene" }));

    await waitFor(() => expect(loadQueryOf(engine.sourceId)).toBeUndefined());
    await waitFor(() => expect(anyPane()).toBeNull());
  });

  it("keeps Wikidata's row, with no Remove, once the last imported Dataset is removed (093)", async () => {
    const engine = await importEngine();
    // The Scene always has Wikidata bound (SceneRoute), so the drawer is never left without a row.
    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
    render(<DatasetsFaces />);
    openDrawer();

    fireEvent.click(screen.getByRole("button", { name: `Remove ${engine.sourceName} from the Scene` }));

    await waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBe(0));
    const rows = within(screen.getByRole("region", { name: "Datasets" })).getAllByRole("listitem");
    expect(rows).toHaveLength(1);
    expect(within(rows[0]!).getByText("Wikidata")).toBeTruthy();
    expect(within(rows[0]!).queryByRole("button", { name: /^Remove/ })).toBeNull();
  });

  it("offers no Remove on the host vault's row: the eye hides it, and nothing could bring it back (093)", async () => {
    const vault = await importEngine();
    // The host's sync re-reads this Dataset in place on every snapshot; a Remove would take its Queries for good.
    vi.mocked(hostVaultDatasetId).mockReturnValue(vault.sourceId);
    render(<DatasetsFaces />);
    openDrawer();

    expect(screen.getByRole("button", { name: `Hide ${vault.sourceName}` })).toBeTruthy();
    expect(screen.queryByRole("button", { name: `Remove ${vault.sourceName} from the Scene` })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${vault.sourceName} `) }));
    expect(paneOf(vault.sourceName).queryByRole("button", { name: "Remove from the Scene" })).toBeNull();
  });

  it("says so when a removal fails, instead of dropping it (093)", async () => {
    const engine = await importEngine();
    const failing = vi.spyOn(useSceneDataSourceStore.getState(), "detachSource").mockImplementation(() => {
      throw new Error("the store would not let go");
    });
    try {
      render(<DatasetsFaces />);
      openDrawer();

      fireEvent.click(screen.getByRole("button", { name: `Remove ${engine.sourceName} from the Scene` }));

      await waitFor(() => expect(toastError).toHaveBeenCalled());
      expect(toastError.mock.calls[0]![0]).toContain(engine.sourceName);
      expect(JSON.stringify(toastError.mock.calls[0])).toContain("the store would not let go");
    } finally {
      failing.mockRestore();
    }
  });

  it("opens one pane at a time in the face's place: what the Dataset can do, then a place for its Mapping", async () => {
    const engine = await importEngine();
    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
    render(<DatasetsFaces />);
    openDrawer();

    const engineName = screen.getByRole("button", { name: new RegExp(`^${engine.sourceName} `) });
    expect(engineName.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(engineName);

    // The pane takes the list's place, with a way back.
    const pane = screen.getByRole("region", { name: `${engine.sourceName}, in the Scene` });
    expect(screen.queryByRole("button", { name: new RegExp(`^${engine.sourceName} `) })).toBeNull();
    const can = within(pane).getByRole("list", { name: "What it can do" });
    expect(within(can).getAllByRole("listitem").map((chip) => chip.textContent)).toEqual([
      "Load",
      "Search",
      "Expand",
      "Path",
      "Match",
    ]);
    const detailRoot = can.closest("[data-dataset-details]")!;
    const slots = [...detailRoot.querySelectorAll("[data-slot]")].map((slot) => slot.getAttribute("data-slot"));
    // Its stacked files come first (Task 5b fills them), the Mapping panel last (Task 7).
    expect(slots).toEqual(["files", "mapping"]);

    back();
    expect(anyPane()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Wikidata / }));
    const wikidata = paneOf("Wikidata");
    expect(within(wikidata.getByRole("list", { name: "What it can do" })).getByText("Similar")).toBeTruthy();
    // A live Dataset has no files to stack, and nothing fetched yet.
    expect(wikidata.queryByRole("list", { name: "Files, stacked" })).toBeNull();
    expect(wikidata.getByText(/^Nothing fetched yet\./)).toBeTruthy();
    expect(useDatasetsDrawerStore.getState().openedSourceId).toBe("wd-1");

    back();
    expect(useDatasetsDrawerStore.getState().openedSourceId).toBeNull();
    expect(screen.queryByRole("region", { name: "Wikidata, in the Scene" })).toBeNull();
  });

  it("forgets a pane whose Dataset left the Scene while the other face showed, so a re-attached Dataset opens none", () => {
    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
    render(<DatasetsFaces />);
    openDrawer();
    fireEvent.click(screen.getByRole("button", { name: /^Wikidata / }));
    expect(useDatasetsDrawerStore.getState().openedSourceId).toBe("wd-1");

    // The In the Scene face is not mounted while Library shows; the pane is forgotten all the same.
    act(() => useDatasetsDrawerStore.getState().showLibrary());
    act(() => useSceneDataSourceStore.getState().detachSource("wd-1"));
    expect(useDatasetsDrawerStore.getState().openedSourceId).toBeNull();

    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
    act(() => useDatasetsDrawerStore.getState().setFace("scene"));
    expect(screen.queryByRole("region", { name: "Wikidata, in the Scene" })).toBeNull();
    expect(screen.getByRole("button", { name: /^Wikidata / }).getAttribute("aria-expanded")).toBe("false");
  });

  it("imports files dropped on Add data as one new Dataset, which the Scene's drop target leaves alone", async () => {
    render(
      <>
        <SceneDatasetDropTarget />
        <DatasetsFaces />
      </>,
    );
    openDrawer();
    const zone = document.querySelector("[data-add-data-zone]")!;
    expect(zone.textContent).not.toMatch(/Add data|Drop files/);

    await act(async () => {
      zone.dispatchEvent(fileDrop([new File([graphJson("n")], "notes.json", { type: "application/json" })]));
    });

    await waitFor(() => expect(useImportedDatasetStore.getState().datasets.size).toBe(1));
    expect(toastSuccess).not.toHaveBeenCalled();
    const [datasetId] = useImportedDatasetStore.getState().datasets.keys();
    // The new Dataset's row is marked. Its pane is a person's to open: none opens by itself (#195).
    await waitFor(() => expect(useDatasetsDrawerStore.getState().markedSourceIds).toEqual([datasetId]));
    expect(rowNamed("notes").getAttribute("data-marked")).toBe("true");
    expect(within(rowNamed("notes") as HTMLElement).getByRole("button", { name: /^notes / }).getAttribute("aria-current")).toBe("true");
    expect(useDatasetsDrawerStore.getState().openedSourceId).toBeNull();
    expect(anyPane()).toBeNull();
    expect(useNamedQueryStore.getState().queries.filter((query) => query.producer.kind === "remote")).toHaveLength(1);
    // Picking the row opens its pane, and the mark has done its work.
    fireEvent.click(within(rowNamed("notes") as HTMLElement).getByRole("button", { name: /^notes / }));
    expect(paneOf("notes")).toBeTruthy();
    back();
    expect(rowNamed("notes").getAttribute("data-marked")).toBeNull();
  });

  it("leaves the pane a person has open as it is when a drop on the Scene adds another Dataset", async () => {
    const engine = await importEngine();
    render(
      <>
        <SceneDatasetDropTarget />
        <DatasetsFaces />
      </>,
    );
    openDrawer();
    fireEvent.click(within(rowNamed(engine.sourceName) as HTMLElement).getByRole("button", { name: /^engine / }));
    expect(paneOf(engine.sourceName)).toBeTruthy();

    await act(async () => {
      window.dispatchEvent(fileDrop([new File([graphJson("n")], "notes.json", { type: "application/json" })]));
    });
    // The new Dataset is marked (its row shows the mark once the list is back).
    await waitFor(() => expect(useDatasetsDrawerStore.getState().markedSourceIds).toHaveLength(1));
    // Still the one the person picked, and only that one.
    expect(paneOf(engine.sourceName)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "notes, in the Scene" })).toBeNull();
  });

  it("closes the pane of a Dataset that left the Scene, and does not open it again when the same file comes back", async () => {
    const engine = await importEngine();
    render(<DatasetsFaces />);
    openDrawer();
    fireEvent.click(within(rowNamed(engine.sourceName) as HTMLElement).getByRole("button", { name: /^engine / }));
    expect(paneOf(engine.sourceName)).toBeTruthy();

    // Detached as the palette's `detach` does it: its Queries go, then the source.
    await act(async () => {
      await runQueryCommand({ family: "structural", kind: "detach", sourceId: engine.sourceId });
    });
    expect(screen.queryByRole("button", { name: /^engine / })).toBeNull();
    expect(anyPane()).toBeNull();
    expect(useDatasetsDrawerStore.getState().openedSourceId).toBeNull();

    // The same file has the same Dataset id: it is back as a row, and its pane stays a person's to open.
    await act(async () => {
      await importEngine();
    });
    expect(rowNamed(engine.sourceName)).toBeTruthy();
    expect(anyPane()).toBeNull();
  });

  it("offers the file picker under Add data, and the way to what can be added beside it", () => {
    render(<DatasetsFaces />);
    openDrawer();
    expect(screen.getByRole("button", { name: "Import a graph file" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "See what can be added" })).toBeTruthy();
    // The sample is offered by the Connector that reads it, on the Library face (#195).
    expect(screen.queryByRole("button", { name: /Try a sample graph/ })).toBeNull();
  });

  // #204: the second way in to the Workspace overview, beside the Scene card's line.
  it("links to the Workspace overview from its foot, beside the way to what can be added", () => {
    render(<DatasetsFaces />);
    openDrawer();
    const links = screen.getByRole("region", { name: "Datasets" }).querySelector<HTMLElement>("[data-drawer-links]")!;
    const overview = within(links).getByRole("link", { name: "Workspace overview" });
    expect(overview.getAttribute("href")).toBe("/workspace");
    const library = within(links).getByRole("button", { name: "See what can be added" });
    expect(library.compareDocumentPosition(overview) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // scene-ux R21: in a narrow Panel a foot link wraps its words, never truncates them.
  it("lets the foot's links and the import button wrap their words (scene-ux R21)", () => {
    render(<DatasetsFaces />);
    openDrawer();
    const region = screen.getByRole("region", { name: "Datasets" });
    const links = [...region.querySelectorAll<HTMLElement>("[data-drawer-links] a, [data-drawer-links] button")];
    expect(links.length).toBe(2);
    for (const link of links) {
      expect(link.classList.contains("max-w-full")).toBe(true);
      // `min-h-8` contains `h-8`, so the fixed height is checked by the class token itself.
      expect(link.classList.contains("min-h-8")).toBe(true);
      expect(link.classList.contains("h-8")).toBe(false);
    }
    expect(screen.getByRole("button", { name: "Import a graph file" }).classList.contains("max-w-full")).toBe(true);
  });
});

describe("the Datasets face, stacked files and drops onto a row (#88)", () => {
  it("opens an imported row's pane on its stacked files and what each gave", async () => {
    const [bike] = await importGraphFiles([asDroppedFile(bikeLiaison()), asDroppedFile(bikeMetadata())]);
    render(<DatasetsFaces />);
    openDrawer();

    const row = rowNamed(bike!.sourceName) as HTMLElement;
    expect(within(row).getByText("Read as the data suggests · 2 files · 10 nodes")).toBeTruthy();
    fireEvent.click(within(row).getByRole("button", { name: new RegExp(`^${bike!.sourceName} `) }));

    const files = paneOf(bike!.sourceName).getByRole("list", { name: "Files, stacked" });
    // Files first, before what the Dataset can do.
    expect(files.closest('[data-slot="files"]')).toBeTruthy();
    const sheets = within(files).getAllByRole("listitem");
    expect(sheets.map((sheet) => within(sheet).getByText(/\.json$/).textContent)).toEqual([
      "Toy Bike_liaison_graph.json",
      "Toy Bike_metadata.json",
    ]);
    expect(within(sheets[0]!).getByText("6 Part · 5 links")).toBeTruthy();
    expect(within(sheets[1]!).getByText("6 Part · 4 Part group · places")).toBeTruthy();
  });

  it("shows an imported Dataset's own counts while it is hidden", async () => {
    const engine = await importEngine();
    render(<DatasetsFaces />);
    openDrawer();

    fireEvent.click(screen.getByRole("button", { name: `Hide ${engine.sourceName}` }));
    await waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBe(0));

    const row = rowNamed(engine.sourceName) as HTMLElement;
    expect(row.getAttribute("data-hidden")).toBe("true");
    expect(within(row).getByText("Read as the data suggests · 1 file · 2 nodes")).toBeTruthy();
  });

  it("highlights an imported row while files are dragged over it, and never a Live one", async () => {
    const engine = await importEngine();
    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
    render(<DatasetsFaces />);
    openDrawer();

    const row = rowNamed(engine.sourceName);
    act(() => {
      row.dispatchEvent(fileDrag("dragenter"));
      row.dispatchEvent(fileDrag("dragover"));
    });
    expect(row.getAttribute("data-drop-hot")).toBe("true");
    act(() => {
      row.dispatchEvent(fileDrag("dragleave"));
    });
    expect(row.getAttribute("data-drop-hot")).toBeNull();

    const live = rowNamed("Wikidata");
    act(() => {
      live.dispatchEvent(fileDrag("dragenter"));
      live.dispatchEvent(fileDrag("dragover"));
    });
    expect(live.getAttribute("data-drop-hot")).toBeNull();
  });

  it("highlights its Add data zone while files are dragged over it", () => {
    render(<DatasetsFaces />);
    openDrawer();
    const zone = document.querySelector("[data-add-data-zone]")!;
    act(() => {
      zone.dispatchEvent(fileDrag("dragover"));
    });
    expect(zone.getAttribute("data-drop-hot")).toBe("true");
  });

  it("stacks files dropped onto an imported row onto that Dataset, and the Scene's drop target imports nothing", async () => {
    const bike = await importLiaison();
    render(
      <>
        <SceneDatasetDropTarget />
        <DatasetsFaces />
      </>,
    );
    openDrawer();
    const row = rowNamed(bike.sourceName);
    expect(within(row as HTMLElement).getByText("Read as the data suggests · 1 file · 6 nodes")).toBeTruthy();

    await dropOn(within(row as HTMLElement).getByRole("button", { name: new RegExp(`^${bike.sourceName} `) }), [bikeFile()]);

    await waitFor(() =>
      expect(within(rowNamed(bike.sourceName) as HTMLElement).getByText("Read as the data suggests · 2 files · 10 nodes")).toBeTruthy(),
    );
    expect(rereadImportedDataset).toHaveBeenCalledTimes(1);
    expect(rereadImportedDataset).toHaveBeenCalledWith(bike.sourceId, {
      addFiles: [{ name: "Toy Bike_metadata.json", json: bikeMetadata().json, bytes: bikeFile().size }],
    });
    // One drop, one thing: no new Dataset, no new load Query, no import toast.
    expect(useImportedDatasetStore.getState().datasets.size).toBe(1);
    expect(remoteQueryCount()).toBe(1);
    expect(toastSuccess).toHaveBeenCalledTimes(1);
    expect(toastSuccess.mock.calls[0]![0]).toBe(`Stacked "Toy Bike_metadata.json" onto ${bike.sourceName}`);
    // The Scene re-reads in place: the parts' groups arrive under the same Dataset id.
    await waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBe(10));
    // The row is marked and names both files. Its pane is a person's to open (#195).
    expect(rowNamed(bike.sourceName).getAttribute("data-marked")).toBe("true");
    expect(rowNamed(bike.sourceName).querySelector("[data-row-files]")?.textContent).toContain("Toy Bike_metadata.json");
    expect(useDatasetsDrawerStore.getState().openedSourceId).toBeNull();
    expect(anyPane()).toBeNull();
    expect(rowNamed(bike.sourceName).getAttribute("data-drop-hot")).toBeNull();
    // Opened, it shows its files, the new one last.
    fireEvent.click(within(rowNamed(bike.sourceName) as HTMLElement).getByRole("button", { name: new RegExp(`^${bike.sourceName} `) }));
    const files = paneOf(bike.sourceName).getByRole("list", { name: "Files, stacked" });
    expect(within(files).getAllByRole("listitem")).toHaveLength(2);
  });

  it("stacks files dropped on a Dataset's pane onto that Dataset: the list that says \"Drop a file here to stack it\" is there", async () => {
    const bike = await importLiaison();
    render(
      <>
        <SceneDatasetDropTarget />
        <DatasetsFaces />
      </>,
    );
    openDrawer();
    fireEvent.click(within(rowNamed(bike.sourceName) as HTMLElement).getByRole("button", { name: new RegExp(`^${bike.sourceName} `) }));
    const pane = () => screen.getByRole("region", { name: `${bike.sourceName}, in the Scene` });
    expect(pane().querySelector('[data-slot="files"]')?.textContent).toContain("Drop a file here to stack it");
    const list = () => paneOf(bike.sourceName).getByRole("list", { name: "Files, stacked" });

    // Dragged over the list, the whole pane lights up: it is the drop target.
    act(() => {
      list().dispatchEvent(fileDrag("dragenter"));
      list().dispatchEvent(fileDrag("dragover"));
    });
    expect(pane().getAttribute("data-drop-hot")).toBe("true");
    await dropOn(list(), [bikeFile()]);

    await waitFor(() => expect(within(list()).getAllByRole("listitem")).toHaveLength(2));
    expect(rereadImportedDataset).toHaveBeenCalledTimes(1);
    expect(rereadImportedDataset).toHaveBeenCalledWith(bike.sourceId, {
      addFiles: [{ name: "Toy Bike_metadata.json", json: bikeMetadata().json, bytes: bikeFile().size }],
    });
    // One drop, one thing: the Scene's own drop target imported no new Dataset.
    expect(useImportedDatasetStore.getState().datasets.size).toBe(1);
    expect(remoteQueryCount()).toBe(1);
    expect(toastSuccess).toHaveBeenCalledTimes(1);
    expect(toastSuccess.mock.calls[0]![0]).toBe(`Stacked "Toy Bike_metadata.json" onto ${bike.sourceName}`);
    // The pane the person had open stays open, on the same Dataset.
    expect(pane().getAttribute("data-drop-hot")).toBeNull();
    expect(useDatasetsDrawerStore.getState().openedSourceId).toBe(bike.sourceId);
  });

  it("says in the pane why a file dropped there could not be stacked", async () => {
    const engine = await importEngine();
    render(
      <>
        <SceneDatasetDropTarget />
        <DatasetsFaces />
      </>,
    );
    openDrawer();
    fireEvent.click(within(rowNamed(engine.sourceName) as HTMLElement).getByRole("button", { name: /^engine / }));
    const pane = screen.getByRole("region", { name: "engine, in the Scene" });

    await dropOn(pane, [new File(["{ not json"], "broken.json", { type: "application/json" })]);

    const alert = await within(pane).findByRole("alert");
    expect(alert.textContent).toContain('Couldn\'t stack "broken.json". It is not valid JSON');
    expect(useImportedDatasetStore.getState().datasets.size).toBe(1);
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("leaves a drop on a Live dataset's pane to the Scene: it has no files to stack onto", async () => {
    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
    render(<DatasetsFaces />);
    openDrawer();
    fireEvent.click(within(rowNamed("Wikidata") as HTMLElement).getByRole("button", { name: /^Wikidata / }));
    const pane = screen.getByRole("region", { name: "Wikidata, in the Scene" });
    const over = fileDrag("dragover");
    act(() => {
      pane.dispatchEvent(over);
    });
    expect(over.defaultPrevented).toBe(false);
    expect(pane.getAttribute("data-drop-hot")).toBeNull();
  });

  it("shows on the row why a dropped file could not be read, and stacks nothing", async () => {
    const engine = await importEngine();
    render(
      <>
        <SceneDatasetDropTarget />
        <DatasetsFaces />
      </>,
    );
    openDrawer();

    await dropOn(rowNamed(engine.sourceName), [new File(["{ not json"], "broken.json", { type: "application/json" })]);

    const alert = await within(rowNamed(engine.sourceName) as HTMLElement).findByRole("alert");
    expect(alert.textContent).toContain('Couldn\'t stack "broken.json". It is not valid JSON');
    expect(rereadImportedDataset).not.toHaveBeenCalled();
    expect(useImportedDatasetStore.getState().datasets.size).toBe(1);
    expect(remoteQueryCount()).toBe(1);

    fireEvent.click(within(alert).getByRole("button", { name: "Dismiss" }));
    expect(within(rowNamed(engine.sourceName) as HTMLElement).queryByRole("alert")).toBeNull();
  });

  it("shows on the row a stack the Dataset can't take", async () => {
    const engine = await importEngine();
    render(<DatasetsFaces />);
    openDrawer();

    const notes = new File([JSON.stringify({ title: "Shopping", items: "milk, eggs" })], "notes.json", {
      type: "application/json",
    });
    await dropOn(rowNamed(engine.sourceName), [notes]);

    const alert = await within(rowNamed(engine.sourceName) as HTMLElement).findByRole("alert");
    expect(alert.textContent).toContain('"notes.json" has nothing to add');
    expect(rereadImportedDataset).toHaveBeenCalledTimes(1);
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("does nothing with a drop on a Live row but say where files go", async () => {
    await importEngine();
    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
    render(
      <>
        <SceneDatasetDropTarget />
        <DatasetsFaces />
      </>,
    );
    openDrawer();

    await dropOn(rowNamed("Wikidata"), [new File([graphJson("x")], "extra.json", { type: "application/json" })]);

    expect(within(rowNamed("Wikidata") as HTMLElement).getByRole("status").textContent).toBe(
      "Drop files onto an imported Dataset",
    );
    // Give a stray import the time it would take to land.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(rereadImportedDataset).not.toHaveBeenCalled();
    expect(useImportedDatasetStore.getState().datasets.size).toBe(1);
    expect(remoteQueryCount()).toBe(1);
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});
