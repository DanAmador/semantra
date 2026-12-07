// @vitest-environment jsdom
import { GRAPHIFY_READY_MAPPING, inferMapping, shapeOf, type ReadyMapping } from "@semantra/core";
import { act, cleanup, fireEvent, render as renderBare, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), loading: vi.fn() }),
}));

// No Connector is marked Pro yet (#197), and an official or Pro one cannot be registered: a test
// adds its made-up one to the entries. Empty, the entries are the app's own. The module's own
// readers of the entries are derived again over the list with the made-up one in it, exactly as
// the module derives them, so the made-up one is real to everything under test: the library lists
// it, and a drop is matched against its Ready mapping when it is available (`allReadyMappings`).
const added = vi.hoisted(() => ({ entries: [] as unknown[] }));
vi.mock("@/entities/query/model/connectorEntries", async (importOriginal) => {
  type Module = typeof import("@/entities/query/model/connectorEntries");
  const actual = await importOriginal<Module>();
  const connectorEntries: Module["connectorEntries"] = () => [
    ...actual.connectorEntries(),
    ...(added.entries as import("@/entities/query/model/connectorEntries").ConnectorEntry[]),
  ];
  const availableConnectorEntries: Module["availableConnectorEntries"] = (input) =>
    connectorEntries().filter((entry) => actual.isConnectorAvailable(entry, input));
  const availableReadyMappings: Module["availableReadyMappings"] = (input) =>
    availableConnectorEntries(input).flatMap((entry) => (entry.working.by === "reading" ? [entry.working.readyMapping] : []));
  const availableConnectorFiles: Module["availableConnectorFiles"] = (input) =>
    availableConnectorEntries(input).flatMap((entry) => (entry.takes.kind === "files" ? [entry.takes.files] : []));
  return { ...actual, connectorEntries, availableConnectorEntries, availableReadyMappings, availableConnectorFiles };
});

// The real command runner, watched: a match picked in an entry's search runs through it and nothing else.
vi.mock("@/entities/query/command/runQueryCommand", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/entities/query/command/runQueryCommand")>();
  return { ...actual, runQueryCommand: vi.fn(actual.runQueryCommand) };
});

import { useGraphStore } from "@/entities/brain/store";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { allReadyMappings, useSavedMappingsStore } from "@/entities/query/lib/importedConnector/savedMappings";
import { connectorRegistry, type ConnectorDefinition } from "@/entities/query/model/connector";
import { registerPrivateConnector, type ConnectorEntry } from "@/entities/query/model/connectorEntries";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { DatasetsFaces } from "@/features/datasets/drawer/__fixtures__/DatasetsFaces";
import { DatasetPane, type DatasetPaneTab } from "@/features/datasets/drawer/DatasetPane";
import type { DatasetRowModel } from "@/features/datasets/drawer/datasetRows";
import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { importGraphFile, importGraphFiles } from "@/features/datasets/model/importGraph";
import { rereadImportedDataset } from "@/features/datasets/model/rereadDataset";
import { MAP_OF_MATH_SAMPLE } from "@/features/datasets/model/sampleGraphs";
import { SceneDatasetDropTarget } from "@/features/datasets/ui/SceneDatasetDropTarget";
import { usePhoneSheetStore } from "@/features/scene/dock/phone/phoneSheetStore";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { JobsPopup } from "@/features/scene/ui/JobsPopup";
import { useSceneObstructionsStore } from "@/features/shell/obstructions/sceneObstructions";
import { queryClient } from "@/shared/api/queryClient";
import { useLocalJobStore } from "@/shared/jobs/useLocalJobStore";

// The Datasets faces sit under the app's router: they carry a link to the Workspace overview (#204).
const render = (ui: ReactElement) => renderBare(ui, { wrapper: MemoryRouter });

/**
 * The Connector library in the Datasets drawer (#195): the drawer's two faces, the library's
 * groups, an entry's row and its pane, and using an entry. A test run registers no private
 * Connector, so the library starts as a public build's; a private or a Pro one here is made up.
 */

/** A file of Graphify's shape: nodes with a community and a file type, links with a relation. */
const GRAPHIFY_JSON = JSON.stringify({
  nodes: [
    { id: "a", label: "Alpha", file_type: "code", community: 0, community_name: "Core" },
    { id: "b", label: "Beta", file_type: "code", community: 0, community_name: "Core" },
  ],
  links: [{ source: "a", target: "b", relation: "calls", confidence: "EXTRACTED" }],
});

/** A file of a shape nothing fits. */
const INVENTORY_JSON = JSON.stringify({
  nodes: [
    { id: "w1", name: "North", kind: "warehouse" },
    { id: "b1", name: "A-01", kind: "bin" },
  ],
  links: [{ source: "w1", target: "b1", type: "holds" }],
});

const jsonFile = (name: string, text: string) => new File([text], name, { type: "application/json" });

/** A private Connector that reads files, as its pack would register it. */
const PRIVATE: ConnectorEntry = {
  id: "made-up-private",
  name: "Workshop",
  kind: "private",
  takes: { kind: "files", files: "a workshop export" },
  working: {
    by: "reading",
    connectorId: "imported",
    readyMapping: { ...GRAPHIFY_READY_MAPPING, id: "workshop", name: "Workshop" },
  },
  library: {
    takes: "Reads a workshop export",
    about: "One file from the workshop.",
    notOffered: "A workshop export stores no meaning.",
    tools: [{ name: "Bench review", says: "Goes over the bench." }],
  },
};

/** A file only the made-up Pro connector reads: no other Connector's Ready mapping fits its fields. */
const ARCHIVE_JSON = JSON.stringify({
  nodes: [
    { id: "r1", title: "Ledger", shelf: "A", era: "1800s" },
    { id: "r2", title: "Deed", shelf: "B", era: "1900s" },
  ],
  links: [{ source: "r1", target: "r2", type: "cites" }],
});
const ARCHIVE_FILES = [{ name: "archive.json", json: JSON.parse(ARCHIVE_JSON) as unknown }];
const ARCHIVE_MAPPING = inferMapping(ARCHIVE_FILES);

/**
 * A Pro connector that reads files, to check the lock: none ships yet (#197). Its Ready mapping is
 * its own, made on its own file, so a read with it can be told from a read with anything else.
 */
const PRO: ConnectorEntry = {
  id: "made-up-pro",
  name: "Archive",
  kind: "pro",
  takes: { kind: "files", files: "an archive export" },
  working: {
    by: "reading",
    connectorId: "imported",
    readyMapping: {
      id: "archive",
      name: "Archive",
      shape: shapeOf(ARCHIVE_MAPPING, ARCHIVE_FILES),
      mapping: ARCHIVE_MAPPING,
      summary: GRAPHIFY_READY_MAPPING.summary,
    },
  },
  library: { takes: "Reads an archive export", about: "One file from the archive." },
};

/** One of Your mappings that fits Graphify's file too: a plain drop is read with it, since a person's own wins. */
const MINE: ReadyMapping = { ...GRAPHIFY_READY_MAPPING, id: "saved:mine", name: "My reading" };

const taken: (() => void)[] = [];

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  useSavedMappingsStore.getState().replaceAll([]);
  queryClient.clear();
  useLocalJobStore.getState().clearAll();
  useSceneSessionStore.getState().showScene();
  useCommandPaletteStore.getState().close();
  useDatasetsDrawerStore.setState({
    open: false,
    face: "scene",
    openedSourceId: null,
    openedEntryId: null,
    libraryPaneDismissed: false,
    markedSourceIds: [],
    picks: 0,
  });
  useSceneObstructionsStore.getState().setObstructions(null);
  added.entries = [];
  vi.mocked(runQueryCommand).mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.warning).mockClear();
});

afterEach(() => {
  cleanup();
  usePhoneSheetStore.setState({ mounted: false, shown: false, tabs: [], active: null });
  for (const takeBack of taken.splice(0)) takeBack();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The face shown, as its Panel shows it (`DatasetsFaces`). */
const drawer = () => screen.getByRole("region", { name: "Datasets" });
/** Show a face, as the Panels menu or the face's own link does. */
const pickTab = (name: RegExp) =>
  act(() => (name.test("Library") ? useDatasetsDrawerStore.getState().showLibrary() : useDatasetsDrawerStore.getState().setFace("scene")));
const shownFace = () => useDatasetsDrawerStore.getState().face;

/** Open the Datasets faces on Library, as the Panels menu does. */
const openLibrary = () => {
  act(() => useDatasetsDrawerStore.getState().setOpen(true));
  pickTab(/^Library/);
};

const groupHeadings = () => within(drawer()).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent);
const entryRow = (name: string) => within(drawer()).getByRole("button", { name }).closest("[data-entry-row]") as HTMLElement;
const pick = (name: string) => fireEvent.click(within(drawer()).getByRole("button", { name }));
const entryPane = (name: string) => screen.getByRole("region", { name: `${name}, in the Connector library` });
/**
 * A failed import is told once, in the jobs popup (086, as 081 did for a drop on the Scene): the text it
 * holds, and no copy of it in the pane. The `text` is read from the one popup, and found once on the page.
 */
const jobsPopupSays = async (text: string, pane: HTMLElement) => {
  const popup = await screen.findByRole("status", { name: "Imports" });
  expect(popup.textContent).toContain(text);
  expect(within(pane).queryByRole("alert")).toBeNull();
  expect(screen.getAllByText((content) => content.includes(text))).toHaveLength(1);
};
/** A pane is in the face's place (a Panel's pane is a push): a region of the face, by the same name. */
const PUSHED = /, in (the Connector library|the Scene)$/;
const pushedPane = (name: string) => screen.getByRole("region", { name });
const queryEntryPane = (name: string) => screen.queryByRole("region", { name: `${name}, in the Connector library` });
/** Back from a pane to the face's list, as its Back button does. */
const back = () => fireEvent.click(screen.getByRole("button", { name: /^Back to / }));

/** A file drag event as the browser delivers it: `types` includes "Files". */
const fileDrag = (type: string, files: File[] = []) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], files, dropEffect: "none" } });
  return event;
};
const dropOn = async (element: Element, files: File[]) => {
  await act(async () => {
    element.dispatchEvent(fileDrag("dragenter"));
    element.dispatchEvent(fileDrag("dragover"));
    element.dispatchEvent(fileDrag("drop", files));
  });
};

const loads = () =>
  useNamedQueryStore
    .getState()
    .queries.filter((query) => query.producer.kind === "remote" && query.producer.plan.operation.kind === "load");

describe("the two faces (#195)", () => {
  it("the foot's link goes to the Library face", () => {
    render(<DatasetsFaces />);
    act(() => useDatasetsDrawerStore.getState().setOpen(true));
    fireEvent.click(within(drawer()).getByRole("button", { name: "See what can be added" }));
    expect(shownFace()).toBe("library");
    expect(within(drawer()).getByRole("heading", { name: "Official" })).toBeTruthy();
  });

  // #201: every Connector has a page of its own, on the Connectors page.
  it("links the Library face to the Connectors page", () => {
    render(<DatasetsFaces />);
    openLibrary();
    const link = within(drawer()).getByRole("link", { name: "All Connectors, each on its own page" });
    expect(link.getAttribute("href")).toBe("/connectors");
    pickTab(/^In the Scene/);
    expect(within(drawer()).queryByRole("link", { name: "All Connectors, each on its own page" })).toBeNull();
  });

  it("keeps Add data at the foot of both faces; the file picker and the sample stay with In the Scene", () => {
    render(<DatasetsFaces />);
    openLibrary();
    expect(drawer().querySelector("[data-add-data-zone]")).not.toBeNull();
    expect(within(drawer()).queryByRole("button", { name: "Import a graph file" })).toBeNull();
    pickTab(/^In the Scene/);
    expect(drawer().querySelector("[data-add-data-zone]")).not.toBeNull();
    expect(within(drawer()).getByRole("button", { name: "Import a graph file" })).toBeTruthy();
  });
});

describe("the Library face's groups (#195)", () => {
  it("lists the official Connectors, then Your mappings, and no Private, Pro or Community group in a build with none", () => {
    render(<DatasetsFaces />);
    openLibrary();
    expect(groupHeadings()).toEqual(["Official", "Your mappings"]);
    const official = within(drawer()).getByRole("heading", { name: "Official" }).closest("[data-library-group]") as HTMLElement;
    expect(within(official).getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Graphify",
      "Corpus",
      "Lean",
      "Wikidata",
      "Obsidian",
      "GitHub",
      "TrustGraph",
    ]);
    expect(within(drawer()).getByText(/^None yet\. Drop a file of a shape nothing fits/)).toBeTruthy();
    expect(drawer().textContent).not.toMatch(/Private|Pro connectors|Community/);
  });

  it("lists a private Connector in its own Private group once its pack registered it, and nowhere before", () => {
    const { unmount } = render(<DatasetsFaces />);
    openLibrary();
    expect(drawer().textContent).not.toContain("Workshop");
    unmount();

    taken.push(registerPrivateConnector(PRIVATE));
    render(<DatasetsFaces />);
    openLibrary();
    expect(groupHeadings()).toEqual(["Official", "Private", "Your mappings"]);
    const row = entryRow("Workshop");
    expect(row.closest("[data-library-group]")?.getAttribute("data-library-group")).toBe("private");
    expect(within(row).getByText("Private")).toBeTruthy();
  });

  it("does not list a private Connector that is not available here: not its row, not its name", () => {
    // Registered by no pack: a build without it. Even what the library is handed says nothing of it.
    added.entries = [PRIVATE];
    vi.stubEnv("DEV", false);
    render(<DatasetsFaces />);
    openLibrary();
    expect(groupHeadings()).toEqual(["Official", "Your mappings"]);
    expect(document.body.textContent).not.toContain("Workshop");
  });

  it("lists Your mappings last, newest first", () => {
    useSavedMappingsStore.getState().replaceAll([MINE, { ...MINE, id: "saved:older", name: "Older reading" }]);
    render(<DatasetsFaces />);
    openLibrary();
    expect(groupHeadings().at(-1)).toBe("Your mappings");
    const mine = within(drawer()).getByRole("heading", { name: "Your mappings" }).closest("[data-library-group]") as HTMLElement;
    expect(within(mine).getAllByRole("button").map((button) => button.textContent)).toEqual(["My reading", "Older reading"]);
    // One of Your mappings carries no badge.
    expect(entryRow("My reading").querySelector("[data-entry-badge]")).toBeNull();
  });
});

describe("a library entry's closed row (#195)", () => {
  it("shows a Blueprint glyph, its name and badge, what it takes, and its Capabilities as chips", () => {
    taken.push(registerPrivateConnector(PRIVATE));
    render(<DatasetsFaces />);
    openLibrary();
    const graphify = entryRow("Graphify");
    expect(graphify.querySelector("[data-blueprint-glyph] svg circle")).toBeTruthy();
    expect(within(graphify).getByText("Official")).toBeTruthy();
    expect(within(graphify).getByText("Reads a graph.json")).toBeTruthy();
    const chips = (row: HTMLElement, name: string) =>
      within(within(row).getByRole("list", { name: `What ${name} can do` }))
        .getAllByRole("listitem")
        .map((chip) => chip.textContent?.trim());
    expect(chips(graphify, "Graphify")).toEqual(["Load", "Search", "Expand", "Path", "Match"]);
    expect(chips(entryRow("Wikidata"), "Wikidata")).toEqual(["Search", "Expand", "Path", "Match", "Similar"]);
    // A Tool a Connector adds is a chip of its own.
    expect(chips(entryRow("Workshop"), "Workshop")).toEqual(["Load", "Search", "Expand", "Path", "Match", "Bench review"]);
  });
});

describe("a Pro connector (#195)", () => {
  beforeEach(() => {
    added.entries = [PRO];
  });

  it("is listed in its own group, locked without Pro: its row says so, and its pane says what Pro includes in the place of using it", () => {
    vi.stubEnv("DEV", false);
    render(<DatasetsFaces />);
    openLibrary();
    expect(groupHeadings()).toEqual(["Official", "Pro connectors", "Your mappings"]);
    const row = entryRow("Archive");
    expect(row.getAttribute("data-locked")).toBe("true");
    expect(within(row).getByText(/needs Pro/)).toBeTruthy();

    pick("Archive");
    const pane = within(entryPane("Archive"));
    // What it is stays in view: what it takes, its Blueprint, its Capabilities.
    expect(pane.getByText("One file from the archive.")).toBeTruthy();
    expect(entryPane("Archive").querySelector("[data-blueprint-preview]")).toBeTruthy();
    expect(pane.getByRole("heading", { name: "What it can do" })).toBeTruthy();
    // Using it does not: no drop zone, no file picker, no sample.
    expect(pane.getByText("Archive is a Pro connector")).toBeTruthy();
    expect(pane.getByText(/^Pro includes every Pro connector/)).toBeTruthy();
    expect(entryPane("Archive").querySelector("[data-entry-drop-zone]")).toBeNull();
    expect(entryPane("Archive").querySelector('input[type="file"]')).toBeNull();
    expect(pane.queryByRole("button", { name: /Choose/ })).toBeNull();
  });

  it("reads nothing while locked, by any of the three ways a file arrives: its zone, its picker, a drop with it selected", async () => {
    vi.stubEnv("DEV", false);
    // Locked, its Ready mapping is not among the ones a drop is matched against.
    expect(allReadyMappings().some((ready) => ready.id === "archive")).toBe(false);
    render(
      <>
        <SceneDatasetDropTarget />
        <DatasetsFaces />
      </>,
    );
    openLibrary();
    pick("Archive");
    const pane = entryPane("Archive");
    // Its zone and its picker are not there to take a file.
    expect(pane.querySelector("[data-entry-drop-zone]")).toBeNull();
    expect(pane.querySelector('input[type="file"]')).toBeNull();

    // A drop on the pane, with the locked entry selected: the pane claims nothing, so the drop is
    // the Scene's, read as any drop. Its own file is read as the data suggests, never with it.
    await dropOn(pane.querySelector("[data-entry-locked]")!, [jsonFile("archive.json", ARCHIVE_JSON)]);
    await waitFor(() => expect(useImportedDatasetStore.getState().datasets.size).toBe(1));
    const [dataset] = useImportedDatasetStore.getState().datasets.values();
    expect(dataset!.readWith).toBeNull();

    // And the import itself, told to read with it, refuses: a locked Connector's mapping is not here.
    await expect(
      importGraphFiles([{ name: "second.json", text: ARCHIVE_JSON.replace("Ledger", "Register") }], { readWith: "archive" }),
    ).rejects.toThrow("The mapping chosen to read these files is no longer here.");
    expect(useImportedDatasetStore.getState().datasets.size).toBe(1);
  });

  it("reads a file dropped on its own zone, end to end, where it is available", async () => {
    // Available (development): its Ready mapping is one a drop is matched against.
    expect(allReadyMappings().some((ready) => ready.id === "archive")).toBe(true);
    render(
      <>
        <SceneDatasetDropTarget />
        <DatasetsFaces />
        <JobsPopup />
      </>,
    );
    openLibrary();
    expect(entryRow("Archive").getAttribute("data-locked")).toBeNull();
    pick("Archive");
    expect(entryPane("Archive").querySelector("[data-entry-locked]")).toBeNull();
    const zone = entryPane("Archive").querySelector("[data-entry-drop-zone]")!;
    expect(zone.textContent).toBe("Drop the file here. It is read with Archive, whatever else fits.");

    await dropOn(zone, [jsonFile("archive.json", ARCHIVE_JSON)]);

    await waitFor(() => expect(useImportedDatasetStore.getState().datasets.size).toBe(1));
    const [dataset] = useImportedDatasetStore.getState().datasets.values();
    expect(dataset!.readWith).toEqual({ id: "archive", name: "Archive" });
    // All the way into the Scene: one load Query, its nodes, and its row says what read it.
    expect(loads()).toHaveLength(1);
    await waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBe(2));
    await waitFor(() => expect(within(drawer()).getByText("Read with Archive · 1 file · 2 nodes")).toBeTruthy());
    // A file that is not its own is refused, as by any entry.
    pickTab(/^Library/);
    await dropOn(entryPane("Archive").querySelector("[data-entry-drop-zone]")!, [jsonFile("graph.json", GRAPHIFY_JSON)]);
    await jobsPopupSays('Couldn\'t import "graph.json". This file does not have the shape Archive reads.', entryPane("Archive"));
    expect(useImportedDatasetStore.getState().datasets.size).toBe(1);
  });

  it("reads its file dropped anywhere where it is available: a plain drop finds its Ready mapping", async () => {
    render(<DatasetsFaces />);
    openLibrary();
    await dropOn(drawer().querySelector("[data-add-data-zone]")!, [jsonFile("archive.json", ARCHIVE_JSON)]);
    await waitFor(() => expect(useImportedDatasetStore.getState().datasets.size).toBe(1));
    const [dataset] = useImportedDatasetStore.getState().datasets.values();
    expect(dataset!.readWith).toEqual({ id: "archive", name: "Archive" });
  });
});

describe("the pane for an entry (#195)", () => {
  it("closes when the entry it shows leaves the library", () => {
    useSavedMappingsStore.getState().replaceAll([MINE]);
    render(<DatasetsFaces />);
    openLibrary();
    pick("My reading");
    expect(entryPane("My reading")).toBeTruthy();

    act(() => useSavedMappingsStore.getState().replaceAll([]));
    expect(queryEntryPane("My reading")).toBeNull();
    // Forgotten, not kept as a stale pick: the same mapping saved again opens no pane by itself.
    expect(useDatasetsDrawerStore.getState().openedEntryId).toBeNull();
    act(() => useSavedMappingsStore.getState().replaceAll([MINE]));
    expect(queryEntryPane("My reading")).toBeNull();
  });

  it("spells out an entry: what it takes, its Blueprint as a preview, its Capabilities with the missing one struck through, its sentences", () => {
    render(<DatasetsFaces />);
    openLibrary();
    pick("Graphify");
    const pane = entryPane("Graphify");
    expect(within(pane).getByText("Official connector · reads files")).toBeTruthy();
    expect(within(pane).getByText(/^One file: the graph\.json that Graphify writes/)).toBeTruthy();

    // Its Blueprint, drawn from its Ready mapping's summary by the Blueprint preview.
    const blueprint = pane.querySelector("[data-entry-blueprint]") as HTMLElement;
    expect(blueprint.querySelector("[data-blueprint-tag]")?.textContent).toBe("Preview");
    expect(within(blueprint).getByText("4 kinds, 9 relations. Nothing is loaded, so no counts.")).toBeTruthy();
    const kinds = within(within(blueprint).getByRole("list", { name: "Kinds" })).getAllByRole("listitem");
    expect(kinds.map((kind) => kind.textContent)).toEqual(GRAPHIFY_READY_MAPPING.summary!.kinds.map((kind) => kind.name));
    expect(within(blueprint).getByRole("list", { name: "What the lines mean" })).toBeTruthy();

    // Each Capability it has, with what it does; the one it lacks struck through, with the reason.
    const can = pane.querySelector("[data-capabilities]") as HTMLElement;
    expect([...can.querySelectorAll("li[data-capability]")].map((row) => row.getAttribute("data-capability"))).toEqual([
      "load",
      "search",
      "expand",
      "path",
      "match",
    ]);
    expect(within(can).getByText("Finds how two nodes connect.")).toBeTruthy();
    const missing = can.querySelector("[data-not-offered]") as HTMLElement;
    expect([...missing.querySelectorAll("s")].map((word) => word.textContent)).toEqual(["Similar"]);
    expect(missing.textContent).toContain("Similar needs a Dataset that stores meaning. A graph.json does not.");

    // Its sentences, to read only: nothing in them is pressed.
    const sentences = pane.querySelector("[data-entry-sentences]") as HTMLElement;
    expect(within(sentences).getByText("How it reads a file")).toBeTruthy();
    expect(sentences.textContent).toContain("Nodes come from nodes, split into kinds by their file_type.");
    expect(sentences.textContent).toContain("method: code contains code.");
    expect(within(sentences).queryAllByRole("button")).toEqual([]);
    expect(within(pane).getByText("Official. Made and kept up by Semantra.")).toBeTruthy();
  });

  it("tags a fetching Connector's Blueprint Sample, says what the sample is, and says it has no Mapping", () => {
    render(<DatasetsFaces />);
    openLibrary();
    pick("Wikidata");
    const pane = entryPane("Wikidata");
    expect(within(pane).getByText("Official connector · fetches")).toBeTruthy();
    const blueprint = pane.querySelector("[data-entry-blueprint]") as HTMLElement;
    expect(blueprint.querySelector("[data-blueprint-tag]")?.textContent).toBe("Sample");
    expect(within(blueprint).getByText(/^A sample\. Wikidata has many thousands of kinds/)).toBeTruthy();
    expect(within(within(blueprint).getByRole("list", { name: "Kinds" })).getAllByRole("listitem")).toHaveLength(4);
    expect(pane.querySelector('[data-entry-sentences="fetches"]')?.textContent).toContain("It fetches, so there is no Mapping to show.");
    // What it lacks is struck through, with its own reason.
    expect([...pane.querySelectorAll("[data-not-offered] s")].map((word) => word.textContent)).toEqual(["Load"]);
    expect(pane.querySelector("[data-not-offered]")?.textContent).toContain("Wikidata is fetched a Query at a time.");
  });

  it("puts a Tool a Connector adds on a row of its own, and everything it says of a private Connector comes from its entry", () => {
    taken.push(registerPrivateConnector(PRIVATE));
    render(<DatasetsFaces />);
    openLibrary();
    pick("Workshop");
    const pane = entryPane("Workshop");
    expect(within(pane).getByText("Private connector · reads files")).toBeTruthy();
    expect(within(pane).getByText("One file from the workshop.")).toBeTruthy();
    const tool = pane.querySelector('[data-tool="Bench review"]') as HTMLElement;
    expect(tool.textContent).toContain("Tool");
    expect(tool.textContent).toContain("Bench review. Goes over the bench.");
    expect(pane.querySelector("[data-not-offered]")?.textContent).toContain("A workshop export stores no meaning.");
    expect(within(pane).getByText(/^Private\. It is here because it was made available here\./)).toBeTruthy();
  });

  it("shows one of Your mappings the same way, its sentences open and read only", () => {
    useSavedMappingsStore.getState().replaceAll([MINE]);
    render(<DatasetsFaces />);
    openLibrary();
    pick("My reading");
    const pane = entryPane("My reading");
    expect(within(pane).getByText("Your mapping · reads files")).toBeTruthy();
    expect(pane.querySelector("[data-blueprint-tag]")?.textContent).toBe("Preview");
    const sentences = pane.querySelector("[data-entry-sentences]") as HTMLDetailsElement;
    expect(sentences.open).toBe(true);
    expect(within(sentences).getByText("Its sentences")).toBeTruthy();
    expect(within(sentences).queryAllByRole("button")).toEqual([]);
    // Besides using it, the pane renames and deletes it (#196, `yourMappings.test.tsx`). In the face's
    // place it leads with the way back, and its close closes the Panel.
    expect(within(pane).getAllByRole("button").map((button) => button.textContent?.trim() || button.getAttribute("aria-label"))).toEqual([
      "Library",
      "Rename",
      "Delete",
      "Close Datasets",
      "Choose a file",
    ]);
  });

  it("says so when a mapping keeps no Blueprint yet", () => {
    const { summary: _summary, ...bare } = MINE;
    useSavedMappingsStore.getState().replaceAll([bare]);
    render(<DatasetsFaces />);
    openLibrary();
    pick("My reading");
    expect(within(entryPane("My reading")).getByText(/^No Blueprint is kept with it yet\./)).toBeTruthy();
    expect(entryPane("My reading").querySelector("[data-blueprint-preview]")).toBeNull();
  });
});

describe("the pane in the face's place (#195, spec R13)", () => {
  it("is a push: no pane until an entry is picked, then the entry takes the list's place, with a way back", () => {
    render(<DatasetsFaces />);
    openLibrary();
    // No pane is shown unasked: the list is the face.
    expect(screen.queryByRole("region", { name: PUSHED })).toBeNull();
    expect(screen.queryByRole("region", { name: PUSHED })).toBeNull();

    pick("Graphify");
    const pane = pushedPane("Graphify, in the Connector library");
    // In the face, in the list's place: not a second panel beside it.
    expect(drawer().contains(pane)).toBe(true);
    expect(within(drawer()).queryByRole("button", { name: "Wikidata" })).toBeNull();
    expect(document.activeElement).toBe(pane);
    expect(pane.querySelector("[data-entry-drop-zone]")).toBeTruthy();

    fireEvent.click(within(pane).getByRole("button", { name: "Back to Library" }));
    expect(screen.queryByRole("region", { name: PUSHED })).toBeNull();
    expect(shownFace()).toBe("library");
    expect(document.activeElement).toBe(within(drawer()).getByRole("button", { name: "Graphify" }));
  });

  it("goes back on Escape from inside it, and the face stays", () => {
    render(<DatasetsFaces />);
    openLibrary();
    pick("Wikidata");
    const pane = pushedPane("Wikidata, in the Connector library");
    fireEvent.keyDown(within(pane).getByRole("button", { name: "Back to Library" }), { key: "Escape" });
    expect(screen.queryByRole("region", { name: PUSHED })).toBeNull();
    expect(useDatasetsDrawerStore.getState().open).toBe(true);
    expect(within(drawer()).getByRole("button", { name: "Wikidata" })).toBeTruthy();
  });

  it("pushes a Dataset's shape the same way, back to In the Scene", async () => {
    await importGraphFile({ name: "graph.json", text: GRAPHIFY_JSON });
    render(<DatasetsFaces />);
    act(() => useDatasetsDrawerStore.getState().setOpen(true));
    fireEvent.click(within(drawer()).getByRole("button", { name: /^graph / }));
    const pane = pushedPane("graph, in the Scene");
    expect(drawer().contains(pane)).toBe(true);
    expect(within(pane).getByRole("list", { name: "Files, stacked" })).toBeTruthy();
    fireEvent.click(within(pane).getByRole("button", { name: "Back to In the Scene" }));
    expect(document.activeElement).toBe(within(drawer()).getByRole("button", { name: /^graph / }));
  });
});

describe("using an entry (#195)", () => {
  it("reads a file dropped on an entry's own zone with that entry, whatever else fits, and marks the new Dataset's row", async () => {
    useSavedMappingsStore.getState().replaceAll([MINE]);
    render(
      <>
        <SceneDatasetDropTarget />
        <DatasetsFaces />
      </>,
    );
    openLibrary();
    pick("Graphify");
    const zone = entryPane("Graphify").querySelector("[data-entry-drop-zone]")!;
    expect(zone.textContent).toBe("Drop the file here. It is read with Graphify, whatever else fits.");
    act(() => {
      zone.dispatchEvent(fileDrag("dragover"));
    });
    expect(zone.getAttribute("data-drop-hot")).toBe("true");

    await dropOn(zone, [jsonFile("graph.json", GRAPHIFY_JSON)]);

    await waitFor(() => expect(useImportedDatasetStore.getState().datasets.size).toBe(1));
    const [dataset] = useImportedDatasetStore.getState().datasets.values();
    // A drop anywhere would have been read with the person's own mapping, which fits too.
    expect(dataset!.readWith).toEqual({ id: "graphify", name: "Graphify" });
    // One drop, one import: the Scene's drop target left it alone.
    expect(loads()).toHaveLength(1);
    // The faces go to the new Dataset: In the Scene, its row marked and naming what read it.
    await waitFor(() => expect(shownFace()).toBe("scene"));
    expect(within(drawer()).getByText("Read with Graphify · 1 file · 2 nodes")).toBeTruthy();
    expect(within(drawer()).getByRole("button", { name: /^graph / }).closest("[data-dataset-row]")?.getAttribute("data-marked")).toBe("true");
    // No pane opens by itself: not the Dataset's, and the entry's went with its face.
    expect(screen.queryByRole("region", { name: PUSHED })).toBeNull();
  });

  it("reads two files that each have the entry's shape, dropped on its zone, as two Datasets read with it", async () => {
    useSavedMappingsStore.getState().replaceAll([MINE]);
    render(
      <>
        <SceneDatasetDropTarget />
        <DatasetsFaces />
      </>,
    );
    openLibrary();
    pick("Graphify");
    // Ids of their own, so the two are not one graph in parts.
    const other = GRAPHIFY_JSON.replaceAll('"a"', '"c"').replaceAll('"b"', '"d"');
    await dropOn(entryPane("Graphify").querySelector("[data-entry-drop-zone]")!, [
      jsonFile("alpha.graph.json", GRAPHIFY_JSON),
      jsonFile("beta.graph.json", other),
    ]);

    await waitFor(() => expect(useImportedDatasetStore.getState().datasets.size).toBe(2));
    expect([...useImportedDatasetStore.getState().datasets.values()].map((dataset) => [dataset.name, dataset.readWith?.id])).toEqual([
      ["alpha", "graphify"],
      ["beta", "graphify"],
    ]);
    expect(loads()).toHaveLength(2);
    await waitFor(() => expect(within(drawer()).getAllByText("Read with Graphify · 1 file · 2 nodes")).toHaveLength(2));
    // Both rows are marked: the drawer shows where each file went.
    expect([...drawer().querySelectorAll("[data-dataset-row]")].map((row) => row.getAttribute("data-marked"))).toEqual(["true", "true"]);
  });

  it("reads the sample an entry offers with that entry, whatever else fits", async () => {
    useSavedMappingsStore.getState().replaceAll([MINE]);
    // The bundled sample, as the app fetches it: a file of Graphify's shape.
    vi.stubGlobal("fetch", vi.fn(async () => new Response(GRAPHIFY_JSON)));
    render(<DatasetsFaces />);
    openLibrary();
    pick("Graphify");
    fireEvent.click(within(entryPane("Graphify")).getByRole("button", { name: "Try the sample (393 nodes)" }));

    await waitFor(() => expect(useImportedDatasetStore.getState().datasets.size).toBe(1));
    const [dataset] = useImportedDatasetStore.getState().datasets.values();
    // The zone beside the button says "read with Graphify, whatever else fits": so is its sample.
    expect(dataset!.readWith).toEqual({ id: "graphify", name: "Graphify" });
  });

  it("offers the Map of math sample on the Lean entry and reads it with Lean (#273)", async () => {
    const leanMapJson = JSON.stringify({
      name: "Map of math",
      directed: true,
      nodes: [
        { id: "overview:General algebra", label: "General algebra", type: "Area", theorems: 0, declarations: 0 },
        { id: "overview:General algebra/Numbers", label: "Numbers", type: "Area", theorems: 3674, declarations: 4651 },
        {
          id: "d60374",
          label: "Binomial theorem",
          type: "Theorem",
          decl: "add_pow",
          url: "https://leanprover-community.github.io/mathlib4_docs/Mathlib/Data/Nat/Choose/Sum.html#add_pow",
          wikidata: "Q26708",
        },
      ],
      links: [
        { source: "overview:General algebra/Numbers", target: "overview:General algebra", relation: "part of" },
        { source: "d60374", target: "overview:General algebra/Numbers", relation: "part of" },
        { source: "overview:General algebra/Numbers", target: "overview:General algebra", relation: "builds on", weight: 42 },
      ],
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(leanMapJson)));
    render(<DatasetsFaces />);
    openLibrary();
    pick("Lean");
    const button = within(entryPane("Lean")).getByRole("button", { name: MAP_OF_MATH_SAMPLE.entryButtonLabel });
    fireEvent.click(button);

    await waitFor(() => expect(useImportedDatasetStore.getState().datasets.size).toBe(1));
    const [dataset] = useImportedDatasetStore.getState().datasets.values();
    expect(dataset!.name).toBe(MAP_OF_MATH_SAMPLE.name);
    expect(dataset!.readWith).toEqual({ id: "lean", name: "Lean" });
  });

  it("reads the same file dropped on Add data with the first that fits: the person's own mapping", async () => {
    useSavedMappingsStore.getState().replaceAll([MINE]);
    render(<DatasetsFaces />);
    openLibrary();
    await dropOn(drawer().querySelector("[data-add-data-zone]")!, [jsonFile("graph.json", GRAPHIFY_JSON)]);
    await waitFor(() => expect(useImportedDatasetStore.getState().datasets.size).toBe(1));
    const [dataset] = useImportedDatasetStore.getState().datasets.values();
    expect(dataset!.readWith).toEqual({ id: "saved:mine", name: "My reading" });
  });

  it("reads files dropped on one of Your mappings with that mapping", async () => {
    useSavedMappingsStore.getState().replaceAll([MINE]);
    render(<DatasetsFaces />);
    openLibrary();
    pick("My reading");
    await dropOn(entryPane("My reading").querySelector("[data-entry-drop-zone]")!, [jsonFile("graph.json", GRAPHIFY_JSON)]);
    await waitFor(() => expect(useImportedDatasetStore.getState().datasets.size).toBe(1));
    expect(within(drawer()).getByText("Read with My reading · 1 file · 2 nodes")).toBeTruthy();
  });

  it("imports nothing when the file is not the entry's, and says why once, in the jobs popup", async () => {
    render(
      <>
        <DatasetsFaces />
        <JobsPopup />
      </>,
    );
    openLibrary();
    pick("Graphify");
    await dropOn(entryPane("Graphify").querySelector("[data-entry-drop-zone]")!, [jsonFile("inventory.json", INVENTORY_JSON)]);
    await jobsPopupSays('Couldn\'t import "inventory.json". This file does not have the shape Graphify reads.', entryPane("Graphify"));
    expect(useImportedDatasetStore.getState().datasets.size).toBe(0);
    expect(loads()).toHaveLength(0);
  });

  it("changes nothing when it refuses: a hidden Dataset stays hidden, and the jobs popup says which dropped file and why", async () => {
    // A Graphify Dataset with an unrelated file stacked on it (so read by inference), hidden with its eye.
    const first = await importGraphFile({ name: "graph.json", text: GRAPHIFY_JSON });
    await rereadImportedDataset(first.sourceId, { addFiles: [{ name: "inventory.json", json: JSON.parse(INVENTORY_JSON) }] });
    render(
      <>
        <SceneDatasetDropTarget />
        <DatasetsFaces />
        <JobsPopup />
      </>,
    );
    act(() => useDatasetsDrawerStore.getState().setOpen(true));
    fireEvent.click(within(drawer()).getByRole("button", { name: "Hide graph" }));
    await waitFor(() => expect(loads()[0]!.enabled).toBe(false));
    const nodes = useGraphStore.getState().brain.graph.order;

    pickTab(/^Library/);
    pick("Graphify");
    await dropOn(entryPane("Graphify").querySelector("[data-entry-drop-zone]")!, [jsonFile("graph.json", GRAPHIFY_JSON)]);

    await jobsPopupSays(
      'Couldn\'t import "graph.json". It is already the Dataset “graph”, and Graphify cannot read the files stacked on it since.',
      entryPane("Graphify"),
    );
    // Nothing opened, nothing switched on: its load Query is still off and the Scene is as it was.
    expect(loads()).toHaveLength(1);
    expect(loads()[0]!.enabled).toBe(false);
    expect(useGraphStore.getState().brain.graph.order).toBe(nodes);
    expect(getImportedDataset(first.sourceId)).toMatchObject({ readWith: null, files: [{ name: "graph.json" }, { name: "inventory.json" }] });
    // The faces stay where the person was: on the entry that refused.
    expect(shownFace()).toBe("library");
    expect(useDatasetsDrawerStore.getState().markedSourceIds).toEqual([]);
  });

  it("says so when reading a Dataset's file with another entry drops the corrections made to it", async () => {
    const first = await importGraphFile({ name: "graph.json", text: GRAPHIFY_JSON });
    const dataset = getImportedDataset(first.sourceId)!;
    // A correction: the kind `code` is called Module.
    await rereadImportedDataset(first.sourceId, {
      mapping: {
        ...dataset.fileMapping,
        readings: {
          ...dataset.fileMapping.readings,
          kinds: [...dataset.fileMapping.readings.kinds.filter((kind) => kind.kind !== "code"), { kind: "code", rename: "Module", roles: {} }],
        },
      },
    });
    useSavedMappingsStore.getState().replaceAll([MINE]);
    render(<DatasetsFaces />);
    openLibrary();

    // On the entry that already read it, the corrections stay, and nothing is said of them.
    pick("Graphify");
    await dropOn(entryPane("Graphify").querySelector("[data-entry-drop-zone]")!, [jsonFile("graph.json", GRAPHIFY_JSON)]);
    await waitFor(() => expect(useImportedDatasetStore.getState().datasets.size).toBe(1));
    expect(toast.warning).not.toHaveBeenCalled();

    // On another entry, the file is read again with it: same Dataset, its corrections gone, and the notice says so.
    pickTab(/^Library/);
    // The Graphify pane is still in the list's place: back to the list first.
    if (queryEntryPane("Graphify")) back();
    pick("My reading");
    await dropOn(entryPane("My reading").querySelector("[data-entry-drop-zone]")!, [jsonFile("graph.json", GRAPHIFY_JSON)]);
    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1));
    expect(vi.mocked(toast.warning).mock.calls[0]).toEqual([
      "Read graph again",
      { description: "The corrections made to it before are gone." },
    ]);
    expect(toast.success).not.toHaveBeenCalled();
    expect(useImportedDatasetStore.getState().datasets.size).toBe(1);
    expect(getImportedDataset(first.sourceId)?.readWith?.id).toBe("saved:mine");
  });

  it("takes files from the entry's file picker too, read with that entry", async () => {
    useSavedMappingsStore.getState().replaceAll([MINE]);
    render(<DatasetsFaces />);
    openLibrary();
    pick("Graphify");
    const pane = entryPane("Graphify");
    expect(within(pane).getByRole("button", { name: "Choose a file" })).toBeTruthy();
    expect(within(pane).getByRole("button", { name: "Try the sample (393 nodes)" })).toBeTruthy();
    const input = pane.querySelector("[data-entry-file-input]") as HTMLInputElement;
    expect(input.multiple).toBe(false);
    await act(async () => {
      fireEvent.change(input, { target: { files: [jsonFile("graph.json", GRAPHIFY_JSON)] } });
    });
    await waitFor(() => expect(useImportedDatasetStore.getState().datasets.size).toBe(1));
    const [dataset] = useImportedDatasetStore.getState().datasets.values();
    expect(dataset!.readWith?.name).toBe("Graphify");
  });
});

describe("searching from a Connector that takes a search (#195)", () => {
  /** Wikidata's own search endpoint, answering with one entity; every other address is refused. */
  const wikidataAnswers = () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (!url.includes("wikidata.org") || !url.includes("wbsearchentities")) throw new Error(`unexpected fetch: ${url}`);
      return new Response(JSON.stringify({ search: [{ id: "Q7186", label: "Marie Curie", description: "physicist and chemist" }] }));
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };
  const search = (words: string) => {
    const pane = entryPane("Wikidata");
    fireEvent.change(within(pane).getByRole("textbox", { name: "Search Wikidata" }), { target: { value: words } });
    fireEvent.click(within(pane).getByRole("button", { name: "Search" }));
  };
  /** A code connector, as one that searches: both of these do. */
  const searchOf = (id: "wikidata" | "imported") =>
    connectorRegistry.get(id) as { searchEntities: NonNullable<ConnectorDefinition["searchEntities"]> };
  /** A file's Dataset, first in the Scene: the one the command palette would be on. */
  const importFileDataset = () => importGraphFile({ name: "graph.json", text: GRAPHIFY_JSON });

  it("searches that Connector's own Dataset, whatever else is in the Scene, and fetches the match picked into it", async () => {
    const fetchMock = wikidataAnswers();
    const file = await importFileDataset();
    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
    const fileSearch = vi.spyOn(searchOf("imported"), "searchEntities");
    render(<DatasetsFaces />);
    openLibrary();
    pick("Wikidata");
    const pane = entryPane("Wikidata");
    expect(pane.querySelector("[data-entry-drop-zone]")).toBeNull();
    const field = within(pane).getByRole("textbox", { name: "Search Wikidata" });
    expect(field.getAttribute("placeholder")).toBe("Search Wikidata, for example Marie Curie");

    // "Alpha" names a node of the file's Dataset too: it is not what is searched.
    vi.mocked(runQueryCommand).mockClear();
    search("  Marie Curie ");
    const matches = await within(pane).findByRole("list", { name: "Matches in Wikidata" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![0])).toContain("search=Marie%20Curie");
    expect(fileSearch).not.toHaveBeenCalled();
    const match = within(matches).getByRole("button", { name: /Marie Curie/ });
    expect(match.textContent).toBe("Marie CurieQ7186 · physicist and chemist");
    // Listing matches changes nothing: the drawer is open, and nothing has run.
    expect(runQueryCommand).not.toHaveBeenCalled();
    expect(useDatasetsDrawerStore.getState().open).toBe(true);
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);

    vi.mocked(runQueryCommand).mockResolvedValueOnce(undefined);
    // On a phone, with the library's sheet up.
    usePhoneSheetStore.setState({ mounted: true, shown: true, tabs: ["connector-library"], active: "connector-library" });
    await act(async () => {
      fireEvent.click(match);
    });
    // One Query, bound to Wikidata's Dataset, not to the file's.
    expect(runQueryCommand).toHaveBeenCalledTimes(1);
    const [command, context] = vi.mocked(runQueryCommand).mock.calls[0]!;
    expect(context).toEqual({ sourceId: "wd-1" });
    expect(command).toMatchObject({
      family: "remote",
      proposal: {
        plan: {
          connectorId: "wikidata",
          sourceId: "wd-1",
          sourceName: "Wikidata",
          operation: { kind: "lookup", entity: { id: "Q7186", label: "Marie Curie" } },
        },
      },
    });
    expect(JSON.stringify(command)).not.toContain(file.sourceId);
    // The sheet gets out of the way of what was fetched, and keeps its tab (F3); the store stays open.
    expect(usePhoneSheetStore.getState()).toMatchObject({ shown: false, tabs: ["connector-library"] });
    expect(useDatasetsDrawerStore.getState().open).toBe(true);
  });

  it("says so, and searches nothing, when that Connector has no Dataset in the Scene", async () => {
    const fetchMock = wikidataAnswers();
    await importFileDataset();
    const fileSearch = vi.spyOn(searchOf("imported"), "searchEntities");
    render(<DatasetsFaces />);
    openLibrary();
    pick("Wikidata");
    const pane = entryPane("Wikidata");
    expect(within(pane).getByText("Wikidata is not in this Scene, so there is nothing to search from here.")).toBeTruthy();
    const field = within(pane).getByRole("textbox", { name: "Search Wikidata" }) as HTMLInputElement;
    expect(field.disabled).toBe(true);
    expect((within(pane).getByRole("button", { name: "Search" }) as HTMLButtonElement).disabled).toBe(true);
    // Even submitted past the disabled button, it searches no other Dataset.
    await act(async () => {
      fireEvent.submit(field.closest("form")!);
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(fileSearch).not.toHaveBeenCalled();
    expect(runQueryCommand).not.toHaveBeenCalled();
    expect(useDatasetsDrawerStore.getState().open).toBe(true);
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
  });

  it("says so, and searches nothing else, when that Connector cannot be reached", async () => {
    await importFileDataset();
    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
    const fileSearch = vi.spyOn(searchOf("imported"), "searchEntities");
    vi.spyOn(searchOf("wikidata"), "searchEntities").mockRejectedValue(new Error("Wikidata search failed (503)"));
    render(<DatasetsFaces />);
    openLibrary();
    pick("Wikidata");
    vi.mocked(runQueryCommand).mockClear();
    search("Alpha");
    const alert = await within(entryPane("Wikidata")).findByRole("alert");
    expect(alert.textContent).toBe("Wikidata could not be reached, so nothing was searched. Try again in a moment.");
    expect(fileSearch).not.toHaveBeenCalled();
    expect(runQueryCommand).not.toHaveBeenCalled();
    expect(entryPane("Wikidata").querySelector("[data-entry-search-matches]")).toBeNull();
    expect(useDatasetsDrawerStore.getState().open).toBe(true);
  });

  it("says when there is no match, and when a match could not be fetched", async () => {
    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ search: [] }))));
    render(<DatasetsFaces />);
    openLibrary();
    pick("Wikidata");
    search("Zzyzx quux");
    expect((await within(entryPane("Wikidata")).findByRole("status")).textContent).toBe("Wikidata has no match for “Zzyzx quux”.");
    search("ab");
    expect((await within(entryPane("Wikidata")).findByText("Type a few more letters to search Wikidata.")).getAttribute("role")).toBe("status");

    wikidataAnswers();
    search("Marie Curie");
    const match = await within(entryPane("Wikidata")).findByRole("button", { name: /Marie Curie/ });
    vi.mocked(runQueryCommand).mockRejectedValueOnce(new Error("offline"));
    await act(async () => {
      fireEvent.click(match);
    });
    expect(within(entryPane("Wikidata")).getByRole("alert").textContent).toBe("Marie Curie could not be fetched from Wikidata.");
    expect(useDatasetsDrawerStore.getState().open).toBe(true);
  });
});

describe("In the Scene: what read a Dataset, and an unknown shape (#195)", () => {
  it("says on a Dataset's row what read it, and Live for one that fetches", async () => {
    await importGraphFile({ name: "graph.json", text: GRAPHIFY_JSON });
    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
    render(<DatasetsFaces />);
    act(() => useDatasetsDrawerStore.getState().setOpen(true));
    expect(within(drawer()).getByText("Read with Graphify · 1 file · 2 nodes")).toBeTruthy();
    expect(within(drawer()).getByText("Live · 0 nodes")).toBeTruthy();
    // Read with a Connector: nothing is missing, so no notice.
    expect(drawer().querySelector("[data-unknown-shape]")).toBeNull();
  });

  it("goes from a Dataset's pane to what read it in the library", async () => {
    await importGraphFile({ name: "graph.json", text: GRAPHIFY_JSON });
    render(<DatasetsFaces />);
    act(() => useDatasetsDrawerStore.getState().setOpen(true));
    fireEvent.click(within(drawer()).getByRole("button", { name: /^graph / }));
    const pane = screen.getByRole("region", { name: "graph, in the Scene" });
    expect(within(pane).getByText("Read with: Graphify")).toBeTruthy();
    fireEvent.click(within(pane).getByRole("button", { name: "See it in the library" }));
    expect(shownFace()).toBe("library");
    expect(entryPane("Graphify")).toBeTruthy();
  });

  it("reads an unknown shape first, then offers on its row to save it as your mapping", async () => {
    render(
      <>
        <SceneDatasetDropTarget />
        <DatasetsFaces />
      </>,
    );
    act(() => useDatasetsDrawerStore.getState().setOpen(true));
    await dropOn(drawer().querySelector("[data-add-data-zone]")!, [jsonFile("inventory.json", INVENTORY_JSON)]);

    // Read first, as the data suggests.
    await waitFor(() => expect(useImportedDatasetStore.getState().datasets.size).toBe(1));
    const [dataset] = useImportedDatasetStore.getState().datasets.values();
    expect(dataset!.readWith).toBeNull();
    expect(useGraphStore.getState().brain.graph.order).toBe(2);

    // Then the notice, on its row.
    const row = within(drawer()).getByRole("button", { name: /^inventory / }).closest("[data-dataset-row]") as HTMLElement;
    expect(within(row).getByText("Read as the data suggests · 1 file · 2 nodes")).toBeTruthy();
    const notice = within(row).getByRole("group", { name: "No mapping fit" });
    expect(within(notice).getByText("No Connector or mapping fits this shape")).toBeTruthy();
    expect(notice.textContent).toContain("We read it as best we could: 1 kind and 1 relation.");

    fireEvent.click(within(notice).getByRole("button", { name: "Save as your mapping" }));
    const name = within(notice).getByRole("textbox", { name: "Name your mapping" });
    fireEvent.change(name, { target: { value: "Inventory" } });
    await act(async () => {
      fireEvent.submit(name.closest("form")!);
    });

    // Saved: the row names it, the notice is gone, and it is listed under Your mappings.
    await waitFor(() => expect(getImportedDataset(dataset!.id)?.readWith?.name).toBe("Inventory"));
    expect(within(drawer()).getByText("Read with Inventory · 1 file · 2 nodes")).toBeTruthy();
    expect(drawer().querySelector("[data-unknown-shape]")).toBeNull();
    expect(useSavedMappingsStore.getState().saved.map((ready) => ready.name)).toEqual(["Inventory"]);
    pickTab(/^Library/);
    expect(within(drawer()).getByRole("button", { name: "Inventory" })).toBeTruthy();
  });

  it("shows no notice for a Dataset a person chose to read fresh: a Connector fits its files", async () => {
    const imported = await importGraphFile({ name: "graph.json", text: GRAPHIFY_JSON });
    await rereadImportedDataset(imported.sourceId, { fresh: true });
    expect(getImportedDataset(imported.sourceId)?.readWith).toBeNull();
    render(<DatasetsFaces />);
    act(() => useDatasetsDrawerStore.getState().setOpen(true));
    expect(within(drawer()).getByText("Read as the data suggests · 1 file · 2 nodes")).toBeTruthy();
    expect(drawer().querySelector("[data-unknown-shape]")).toBeNull();
    // A correction to it keeps it a Dataset read fresh by choice: still no notice.
    const dataset = getImportedDataset(imported.sourceId)!;
    await act(async () => {
      await rereadImportedDataset(imported.sourceId, { mapping: dataset.fileMapping });
    });
    expect(drawer().querySelector("[data-unknown-shape]")).toBeNull();
  });

  it("asks what read the files, not what keys they have: a file with a Connector's keys that the Connector reads no node from gets the notice", async () => {
    // Graphify's keys and fields, but its nodes are keyed by `key`: Graphify's Ready mapping reads no node from it.
    const odd = JSON.stringify({
      nodes: [
        { key: "a", label: "A", community: 1, file_type: "code" },
        { key: "b", label: "B", community: 1, file_type: "code" },
      ],
      links: [{ source: "a", target: "b", relation: "calls" }],
    });
    const imported = await importGraphFile({ name: "odd.json", text: odd });
    expect(getImportedDataset(imported.sourceId)?.readWith).toBeNull();
    render(<DatasetsFaces />);
    act(() => useDatasetsDrawerStore.getState().setOpen(true));
    const row = within(drawer()).getByRole("button", { name: /^odd / }).closest("[data-dataset-row]") as HTMLElement;
    expect(within(row).getByRole("group", { name: "No mapping fit" })).toBeTruthy();
  });
});

describe("which files are read with what (#195)", () => {
  const importBoth = async () => {
    await importGraphFile({ name: "graph.json", text: GRAPHIFY_JSON });
    await importGraphFile({ name: "inventory.json", text: INVENTORY_JSON });
    act(() => useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata"));
  };

  it("names a Dataset's files on its row, under what read them", async () => {
    await importBoth();
    render(<DatasetsFaces />);
    act(() => useDatasetsDrawerStore.getState().setOpen(true));
    const row = (name: RegExp) => within(drawer()).getByRole("button", { name }).closest("[data-dataset-row]") as HTMLElement;
    expect(within(row(/^graph /)).getByText("Read with Graphify · 1 file · 2 nodes")).toBeTruthy();
    expect(row(/^graph /).querySelector("[data-row-files]")?.textContent).toBe("graph.json");
    expect(row(/^inventory /).querySelector("[data-row-files]")?.textContent).toBe("inventory.json");
    // A Live dataset has no files.
    expect(row(/^Wikidata /).querySelector("[data-row-files]")).toBeNull();
  });

  it("says in a Dataset's pane what read its files right over the file list", async () => {
    await importBoth();
    render(<DatasetsFaces />);
    act(() => useDatasetsDrawerStore.getState().setOpen(true));
    fireEvent.click(within(drawer()).getByRole("button", { name: /^graph / }));
    const files = screen.getByRole("region", { name: "graph, in the Scene" }).querySelector('[data-slot="files"]') as HTMLElement;
    const reader = files.querySelector("[data-read-with]") as HTMLElement;
    expect(reader.textContent).toContain("Read with: Graphify");
    // The reader comes right before the files it read, in the same section.
    const list = within(files).getByRole("list", { name: "Files, stacked" });
    expect(reader.nextElementSibling).toBe(list);
    expect(within(list).getByText("graph.json")).toBeTruthy();
    expect(within(reader).getByRole("button", { name: "See it in the library" })).toBeTruthy();
    expect(within(reader).getByRole("button", { name: "Read fresh" })).toBeTruthy();
  });

  it("says in the same place, in plain words, that a Dataset was read by inference", async () => {
    await importBoth();
    render(<DatasetsFaces />);
    act(() => useDatasetsDrawerStore.getState().setOpen(true));
    fireEvent.click(within(drawer()).getByRole("button", { name: /^inventory / }));
    const files = screen.getByRole("region", { name: "inventory, in the Scene" }).querySelector('[data-slot="files"]') as HTMLElement;
    const reader = files.querySelector("[data-read-with]") as HTMLElement;
    expect(reader.getAttribute("data-read-with")).toBe("inferred");
    expect(reader.textContent).toBe("Read as the data suggests, with no Connector or mapping.");
    expect(reader.nextElementSibling).toBe(within(files).getByRole("list", { name: "Files, stacked" }));
    // Nothing in the library read it, so there is nothing there to go to.
    expect(within(files).queryByRole("button", { name: "See it in the library" })).toBeNull();
  });

  it("names the Connector a Live dataset is fetched through, where an imported one has its files", async () => {
    await importBoth();
    render(<DatasetsFaces />);
    act(() => useDatasetsDrawerStore.getState().setOpen(true));
    fireEvent.click(within(drawer()).getByRole("button", { name: /^Wikidata / }));
    const pane = screen.getByRole("region", { name: "Wikidata, in the Scene" });
    const reader = pane.querySelector('[data-read-with="fetched"]') as HTMLElement;
    expect(reader.textContent).toContain("Fetched by: Wikidata");
    fireEvent.click(within(reader).getByRole("button", { name: "See it in the library" }));
    expect(entryPane("Wikidata")).toBeTruthy();
  });

  it("says on an entry's closed row how many Datasets with nodes in the Scene it read, and nothing on one with none", async () => {
    await importBoth();
    await importGraphFile({ name: "second.json", text: GRAPHIFY_JSON.replace("Alpha", "Gamma") });
    render(<DatasetsFaces />);
    openLibrary();
    expect(entryRow("Graphify").querySelector("[data-entry-in-scene]")?.textContent).toBe("2 Datasets in the Scene");
    // Wikidata is attached with nothing fetched yet: nothing of it is in the Scene.
    expect(entryRow("Wikidata").querySelector("[data-entry-in-scene]")).toBeNull();
    expect(entryRow("GitHub").querySelector("[data-entry-in-scene]")).toBeNull();

    // Hide one of Graphify's with its eye: its row stays; the entry counts one fewer.
    pickTab(/^In the Scene/);
    fireEvent.click(within(drawer()).getByRole("button", { name: "Hide second" }));
    await waitFor(() => expect(within(drawer()).getByRole("button", { name: "Show second" })).toBeTruthy());
    expect(within(drawer()).getAllByRole("listitem").filter((item) => item.hasAttribute("data-dataset-row"))).toHaveLength(4);
    pickTab(/^Library/);
    await waitFor(() => expect(entryRow("Graphify").querySelector("[data-entry-in-scene]")?.textContent).toBe("1 Dataset in the Scene"));
    // Its pane still lists both, with their files: a hidden one's files are still read with it, and it says so.
    pick("Graphify");
    const datasets = entryPane("Graphify").querySelector("[data-entry-datasets]") as HTMLElement;
    expect([...datasets.querySelectorAll(":scope > ul > li")].map((item) => item.querySelector("button")?.textContent)).toEqual(["graph", "second"]);
    expect([...datasets.querySelectorAll(":scope > ul > li")].map((item) => item.querySelector("[data-entry-dataset-empty]")?.textContent ?? null)).toEqual([
      null,
      "Nothing of it is in the Scene now.",
    ]);
  });

  it("lists in an entry's pane each Dataset it read with that Dataset's files by name, each going to its row on In the Scene", async () => {
    await importBoth();
    await importGraphFile({ name: "second.json", text: GRAPHIFY_JSON.replace("Alpha", "Gamma") });
    render(<DatasetsFaces />);
    openLibrary();
    pick("Graphify");
    const inScene = entryPane("Graphify").querySelector("[data-entry-datasets]") as HTMLElement;
    expect(within(inScene).getByRole("heading", { name: "Its Datasets" })).toBeTruthy();
    const listed = [...inScene.querySelectorAll(":scope > ul > li")].map((item) => [
      item.querySelector("button")?.textContent,
      [...item.querySelectorAll("ul li")].map((file) => file.textContent),
    ]);
    // The inventory, read by inference, is under no entry.
    expect(listed).toEqual([
      ["graph", ["graph.json"]],
      ["second", ["second.json"]],
    ]);
    expect(within(inScene).getAllByText("1 file")).toHaveLength(2);

    fireEvent.click(within(inScene).getByRole("button", { name: "second" }));
    expect(shownFace()).toBe("scene");
    // The Dataset's pane, in the In the Scene face's place.
    const pane = screen.getByRole("region", { name: "second, in the Scene" });
    expect(pane).toBeTruthy();
    expect(useDatasetsDrawerStore.getState().openedSourceId).toMatch(/second/);
  });

  it("says a Dataset a Connector fetches is fetched on demand, and shows no such section for an entry that read nothing", async () => {
    await importBoth();
    render(<DatasetsFaces />);
    openLibrary();
    pick("Wikidata");
    const inScene = entryPane("Wikidata").querySelector("[data-entry-datasets]") as HTMLElement;
    expect(inScene.textContent).toContain("Wikidata");
    expect(inScene.textContent).toContain("fetched on demand");
    back();
    pick("GitHub");
    expect(entryPane("GitHub").querySelector("[data-entry-datasets]")).toBeNull();
  });
});

describe("a Dataset's pane and its tabs (#195)", () => {
  const row: DatasetRowModel = {
    sourceId: "wd-1",
    name: "Wikidata",
    type: "Live",
    tone: "#5d7fa6",
    nodeCount: 0,
    linkCount: 0,
    loadQueryId: null,
    loadEnabled: true,
    datasetId: null,
  };
  const pane = (tabs?: readonly DatasetPaneTab[]) =>
    render(
      <DatasetPane
        row={row}
        placement={{ mode: "side", left: null, width: null }}
        frame={undefined}
        tall
        onCloseDrawer={() => {}}
        tabs={tabs}
      />,
    );

  it("opens on its shape, with its data as the second tab (#202)", () => {
    pane();
    const dialog = screen.getByRole("dialog", { name: "Wikidata, in the Scene" });
    const tabs = within(dialog).getByRole("tablist", { name: "What to show of Wikidata" });
    expect(within(tabs).getAllByRole("tab").map((candidate) => candidate.textContent)).toEqual(["Shape", "Data"]);
    expect(within(dialog).getByText("Live · 0 nodes")).toBeTruthy();
    expect(dialog.querySelector("[data-dataset-details]")).toBeTruthy();
  });

  it("shows no tabs while there is only one", () => {
    pane([{ id: "shape", label: "Shape", render: (_shown, panelId) => <p id={panelId}>Its shape</p> }]);
    const dialog = screen.getByRole("dialog", { name: "Wikidata, in the Scene" });
    expect(within(dialog).queryByRole("tablist")).toBeNull();
    expect(within(dialog).getByText("Its shape")).toBeTruthy();
  });

  it("shows its tabs once there is a second one, and the one picked", () => {
    const second: DatasetPaneTab = { id: "second", label: "Second", render: (shown, panelId) => <p id={panelId}>Second of {shown.name}</p> };
    pane([
      { id: "shape", label: "Shape", render: (_shown, panelId) => <p id={panelId}>Its shape</p> },
      second,
    ]);
    const dialog = screen.getByRole("dialog", { name: "Wikidata, in the Scene" });
    const tabs = within(dialog).getByRole("tablist", { name: "What to show of Wikidata" });
    expect(within(tabs).getAllByRole("tab").map((candidate) => candidate.textContent)).toEqual(["Shape", "Second"]);
    expect(within(dialog).getByText("Its shape")).toBeTruthy();
    fireEvent.mouseDown(within(tabs).getByRole("tab", { name: "Second" }), { button: 0 });
    expect(within(dialog).getByText("Second of Wikidata")).toBeTruthy();
    expect(within(dialog).queryByText("Its shape")).toBeNull();
  });
});
