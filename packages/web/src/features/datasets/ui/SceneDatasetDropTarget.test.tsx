// @vitest-environment jsdom
import { act, cleanup, fireEvent, render as renderBare, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastSuccess = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: toastSuccess, error: vi.fn(), warning: vi.fn(), loading: vi.fn() }),
}));

// Only the vault import is stood in for: the files go through the real importer.
const bringInVault = vi.hoisted(() => vi.fn());
vi.mock("@/features/obsidian-connector/vaultSync", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/obsidian-connector/vaultSync")>()),
  bringInVault,
}));

import { SceneDatasetDropTarget } from "./SceneDatasetDropTarget";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { DatasetsFaces } from "@/features/datasets/drawer/__fixtures__/DatasetsFaces";
import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { claimFileDrop } from "@/features/datasets/drawer/fileDrag";
import { importableExtensions } from "@/features/datasets/model/importGraph";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { useEmptySceneOfferSlot } from "@/features/scene/ui/emptySceneOfferSlot";
import { JobsPopup } from "@/features/scene/ui/JobsPopup";
import { queryClient } from "@/shared/api/queryClient";
import { PHONE_QUERY } from "@/shared/hooks/useIsPhone";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";
import { useLocalJobStore } from "@/shared/jobs/useLocalJobStore";

// The Datasets face sits under the app's router: it carries a link to the Workspace overview (#204).
const render = (ui: ReactElement) => renderBare(ui, { wrapper: MemoryRouter });

const GRAPH_JSON = JSON.stringify({
  nodes: [
    { id: "a", label: "Alpha", file_type: "code", community: 0, community_name: "Core" },
    { id: "b", label: "Beta", file_type: "code", community: 0, community_name: "Core" },
  ],
  links: [{ source: "a", target: "b", relation: "calls", confidence: "EXTRACTED" }],
});

/** A file drag as the browser delivers it: `types` includes "Files". */
const fileDragEvent = (type: string, files: File[] = []) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", {
    value: { types: ["Files"], files, dropEffect: "none" },
  });
  return event;
};

const drop = async (files: File[]) => {
  await act(async () => {
    window.dispatchEvent(fileDragEvent("dragenter"));
    window.dispatchEvent(fileDragEvent("drop", files));
  });
};

let consoleError: ReturnType<typeof vi.spyOn>;

/** The empty Scene's card, as `SceneEmptyState` shows it: it hands the offer its slot. */
const showEmptyCard = (): HTMLElement => {
  const slot = document.createElement("div");
  document.body.append(slot);
  act(() => useEmptySceneOfferSlot.getState().setSlot(slot));
  return slot;
};

const overlay = () => screen.getByText("Drop a graph file or a folder to explore it").closest("[data-drop-overlay]") as HTMLElement;

beforeEach(() => {
  toastSuccess.mockReset();
  bringInVault.mockReset();
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  useLocalJobStore.getState().clearAll();
  queryClient.clear();
  useSceneSessionStore.getState().showScene();
  useDatasetsDrawerStore.setState({ open: false, openedSourceId: null });
  consoleError = vi.spyOn(console, "error");
});

afterEach(() => {
  cleanup();
  useEmptySceneOfferSlot.getState().slot?.remove();
  useEmptySceneOfferSlot.setState({ slot: null });
  consoleError.mockRestore();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("SceneDatasetDropTarget", () => {
  it("offers the sample and the file picker in the empty Scene's card, with no words about formats or dropping", () => {
    const card = within(showEmptyCard());
    render(<SceneDatasetDropTarget />);
    expect(card.getByRole("button", { name: "Try a code graph" })).toBeTruthy();
    expect(card.getByRole("button", { name: "Import a graph file" })).toBeTruthy();
    expect(card.getByText("Import")).toBeTruthy();
    // lean-math: the map of math leads the offer, a press with no file.
    expect(card.getByRole("button", { name: /Map of math/ })).toBeTruthy();
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/Graphify|CQPweb|\.vrt|anywhere on the Scene|Files can be/);
    expect(text).not.toMatch(/\u2014|canvas|\bscene\b/);
  });

  describe("on a phone, where nothing can be dragged", () => {
    const realMatchMedia = window.matchMedia;
    beforeEach(() => {
      window.matchMedia = ((query: string) => ({
        matches: query === PHONE_QUERY,
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      })) as typeof window.matchMedia;
    });
    afterEach(() => {
      window.matchMedia = realMatchMedia;
    });

    it("offers the same two buttons, never a word about dropping", () => {
      const card = within(showEmptyCard());
      render(<SceneDatasetDropTarget />);
      expect(card.getByRole("button", { name: "Try a code graph" })).toBeTruthy();
      expect(card.getByText("Import")).toBeTruthy();
      expect(document.body.textContent).not.toMatch(/\bdrop\b|folder|\u2014|canvas|\bscene\b/i);
    });
  });

  // The card takes its slot back once anything is loaded, and while the palette's pop-up is open (ticket 071).
  it("offers nothing while the empty Scene's card is not showing", () => {
    const offer = () => screen.queryByRole("region", { name: "Bring your own graph" });
    render(<SceneDatasetDropTarget />);
    expect(offer()).toBeNull();
    showEmptyCard();
    expect(offer()).toBeTruthy();
    act(() => useEmptySceneOfferSlot.getState().setSlot(null));
    expect(offer()).toBeNull();
  });

  it("tells a failed drop in the jobs popup alone, never also in the empty Scene's card (081)", async () => {
    const card = showEmptyCard();
    render(
      <>
        <SceneDatasetDropTarget />
        <JobsPopup />
      </>,
    );
    await drop([new File(["{ not json"], "broken.json", { type: "application/json" })]);

    const popup = await screen.findByRole("status", { name: "Imports" });
    expect(within(popup).getAllByText(/This file is not valid JSON/)).toHaveLength(1);
    expect(card.textContent).not.toContain("not valid JSON");
    expect(screen.getAllByText(/This file is not valid JSON/)).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  const renderWithJobs = () =>
    render(
      <>
        <SceneDatasetDropTarget />
        <JobsPopup />
      </>,
    );

  // Formats are named only when a file is refused, in the importer's error (ticket semantra/quiet-scene/133).
  it("names the formats that work when a dropped file is refused", async () => {
    renderWithJobs();
    await drop([new File(["hello"], "notes.txt", { type: "text/plain" })]);

    const popup = await screen.findByRole("status", { name: "Imports" });
    expect(within(popup).getAllByText(/Couldn't import "notes\.txt"\. Only graph files \(\.json[^)]*\) can be imported\./)).toHaveLength(1);
    // Every extension some Connector reads is named, and nothing else is told of formats.
    for (const extension of importableExtensions()) expect(popup.textContent).toContain(extension);
    expect(useGraphStore.getState().brain.graph.order).toBe(0);
  });

  it("shows the drop overlay while a file is dragged over the scene", async () => {
    render(<SceneDatasetDropTarget />);
    await act(async () => {
      window.dispatchEvent(fileDragEvent("dragenter"));
    });
    expect(screen.getByText("Drop a graph file or a folder to explore it")).toBeTruthy();
    await act(async () => {
      window.dispatchEvent(fileDragEvent("dragleave"));
    });
    expect(screen.queryByText("Drop a graph file or a folder to explore it")).toBeNull();
  });

  it("imports a dropped graph file into the scene through queries", async () => {
    render(<SceneDatasetDropTarget />);
    await drop([new File([GRAPH_JSON], "tiny.graph.json", { type: "application/json" })]);

    await waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBe(2));
    expect(screen.queryByText("Drop a graph file or a folder to explore it")).toBeNull();
    expect(
      useNamedQueryStore.getState().queries.some(
        (query) => query.producer.kind === "remote" && query.producer.plan.sourceName === "tiny",
      ),
    ).toBe(true);
    // The Scene's "Added" chip is the one message of an import (130): no success toast.
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("makes a Dataset of each of several files and announces none of them by a toast (130)", async () => {
    render(<SceneDatasetDropTarget />);
    // Two files that are no one model: each becomes a Dataset of its own.
    const plain = JSON.stringify({ nodes: [{ id: "x" }, { id: "y" }, { id: "z" }], links: [{ source: "x", target: "y" }] });
    await drop([
      new File([GRAPH_JSON], "tiny.graph.json", { type: "application/json" }),
      new File([plain], "notes.json", { type: "application/json" }),
    ]);

    await waitFor(() => expect(useImportedDatasetStore.getState().datasets.size).toBe(2));
    // Each file is its own Dataset, and none is announced by a toast (130).
    expect(useImportedDatasetStore.getState().datasets.size).toBe(2);
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("imports a drop of a folder and two files, all of it: the folder as a vault and each file as a Dataset, in one import", async () => {
    bringInVault.mockResolvedValue({
      kind: "done",
      datasetId: "imported-vault-wiki",
      name: "wiki",
      notes: 3,
      cut: 0,
      ignored: 0,
      links: 1,
      unreadable: [],
      meaning: true,
      kept: "saved",
    });
    render(<SceneDatasetDropTarget />);
    const plain = JSON.stringify({ nodes: [{ id: "x" }, { id: "y" }, { id: "z" }], links: [{ source: "x", target: "y" }] });
    const files = [
      new File([GRAPH_JSON], "tiny.graph.json", { type: "application/json" }),
      new File([plain], "notes.json", { type: "application/json" }),
    ];
    const handle = { kind: "directory", name: "wiki" };
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", {
      value: {
        types: ["Files"],
        files,
        dropEffect: "none",
        items: [
          { kind: "file", getAsFile: () => null, getAsFileSystemHandle: () => Promise.resolve(handle) },
          ...files.map((file) => ({ kind: "file", getAsFile: () => file, getAsFileSystemHandle: () => Promise.resolve({ kind: "file" }) })),
        ],
      },
    });
    await act(async () => {
      window.dispatchEvent(fileDragEvent("dragenter"));
      window.dispatchEvent(event);
    });

    await waitFor(() => expect(useImportedDatasetStore.getState().datasets.size).toBe(2));
    expect(bringInVault).toHaveBeenCalledTimes(1);
    expect(bringInVault).toHaveBeenCalledWith({ handle }, expect.objectContaining({ onProgress: expect.any(Function) }));
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("tells the failure of a folder and of a file of one drop together, in the jobs popup, and still imports the rest", async () => {
    bringInVault.mockRejectedValue(new Error("No notes were found in wiki."));
    render(
      <>
        <SceneDatasetDropTarget />
        <JobsPopup />
      </>,
    );
    const good = new File([GRAPH_JSON], "tiny.graph.json", { type: "application/json" });
    const handle = { kind: "directory", name: "wiki" };
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", {
      value: {
        types: ["Files"],
        files: [good],
        dropEffect: "none",
        items: [
          { kind: "file", getAsFile: () => null, getAsFileSystemHandle: () => Promise.resolve(handle) },
          { kind: "file", getAsFile: () => good, getAsFileSystemHandle: () => Promise.resolve({ kind: "file" }) },
        ],
      },
    });
    await act(async () => {
      window.dispatchEvent(fileDragEvent("dragenter"));
      window.dispatchEvent(event);
    });
    expect((await screen.findByRole("status", { name: "Imports" })).textContent).toContain("No notes were found in wiki.");
    expect(useImportedDatasetStore.getState().datasets.size).toBe(1);
  });

  it("opens the Datasets drawer with the row of the Dataset a drop on the Scene imported marked, and no pane (#88, #195)", async () => {
    render(<SceneDatasetDropTarget />);
    await drop([new File([GRAPH_JSON], "tiny.graph.json", { type: "application/json" })]);

    await waitFor(() => expect(useDatasetsDrawerStore.getState().open).toBe(true));
    const [datasetId] = useImportedDatasetStore.getState().datasets.keys();
    // The drawer shows where the files went. Its pane is a person's to open: an import covers no more of the Scene.
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ face: "scene", markedSourceIds: [datasetId], openedSourceId: null });
  });

  it("leaves the drawer shut when a drop imports nothing", async () => {
    render(<SceneDatasetDropTarget />);
    await drop([new File(["{ not json"], "broken.json", { type: "application/json" })]);

    await waitFor(() => expect(useLocalJobStore.getState().jobs).not.toEqual({}));
    await waitFor(() => expect(Object.values(useLocalJobStore.getState().jobs)[0]?.status).toBe("failed"));
    expect(useDatasetsDrawerStore.getState().open).toBe(false);
  });

  it("tells an invalid file's error once, in the import job, with no console error and no banner (081)", async () => {
    render(
      <>
        <SceneDatasetDropTarget />
        <JobsPopup />
      </>,
    );
    await drop([new File(["{ not json"], "broken.json", { type: "application/json" })]);

    const popup = await screen.findByRole("status", { name: "Imports" });
    expect(popup.textContent).toContain('Couldn\'t import "broken.json". This file is not valid JSON');
    // The sentence is on the Scene once: no alert beside the popup, whatever else is open.
    expect(screen.getAllByText(/This file is not valid JSON/)).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(useGraphStore.getState().brain.graph.order).toBe(0);
    expect(consoleError).not.toHaveBeenCalled();

    // Dismissing the popup's row clears it everywhere.
    fireEvent.click(within(popup).getByRole("button", { name: "Dismiss broken.json" }));
    expect(screen.queryByText(/This file is not valid JSON/)).toBeNull();
  });

  it("leaves a drop alone when a nested drop zone already claimed it", async () => {
    render(<SceneDatasetDropTarget />);
    const handled = fileDragEvent("drop", [new File([GRAPH_JSON], "doc.json")]);
    claimFileDrop({ nativeEvent: handled, preventDefault: () => handled.preventDefault() });
    await act(async () => {
      window.dispatchEvent(handled);
    });
    expect(useImportedDatasetStore.getState().datasets.size).toBe(0);
  });

  // The Scene sits in a dock panel, and dockview prevents every drop let go over its panels.
  it("imports a drop the Scene's dock panel only prevented", async () => {
    render(<SceneDatasetDropTarget />);
    const prevented = fileDragEvent("drop", [new File([GRAPH_JSON], "doc.json")]);
    prevented.preventDefault();
    await act(async () => {
      window.dispatchEvent(prevented);
    });
    await waitFor(() => expect(useImportedDatasetStore.getState().datasets.size).toBe(1));
  });

  it("does not listen while the scene is hidden (another page is showing)", async () => {
    useSceneSessionStore.getState().hideScene();
    render(<SceneDatasetDropTarget />);
    await drop([new File([GRAPH_JSON], "tiny.json")]);
    expect(useImportedDatasetStore.getState().datasets.size).toBe(0);
  });

  it("covers the whole Scene while no Datasets face is open", async () => {
    render(<SceneDatasetDropTarget />);
    await act(async () => {
      window.dispatchEvent(fileDragEvent("dragenter"));
    });
    expect(overlay().style.left).toBe("");
    expect(overlay().style.bottom).toBe("");
  });

  it("tells a failed Scene drop in the jobs popup alone while the Datasets face is open (081)", async () => {
    render(
      <>
        <SceneDatasetDropTarget />
        <DatasetsFaces />
        <JobsPopup />
      </>,
    );
    act(() => useDatasetsDrawerStore.getState().setOpen(true));
    await drop([new File(["{ not json"], "broken.json", { type: "application/json" })]);

    const popup = await screen.findByRole("status", { name: "Imports" });
    expect(popup.textContent).toContain('"broken.json"');
    expect(within(screen.getByRole("region", { name: "Datasets" })).queryByRole("alert")).toBeNull();
    expect(screen.getAllByText(/This file is not valid JSON/)).toHaveLength(1);
  });

  it("tells a failed drop on the face's Add data once, in the jobs popup (086)", async () => {
    render(
      <>
        <SceneDatasetDropTarget />
        <DatasetsFaces />
        <JobsPopup />
      </>,
    );
    act(() => useDatasetsDrawerStore.getState().setOpen(true));
    const zone = document.querySelector("[data-add-data-zone]")!;
    await act(async () => {
      zone.dispatchEvent(fileDragEvent("drop", [new File(["{ not json"], "broken.json")]));
    });

    const popup = await screen.findByRole("status", { name: "Imports" });
    expect(popup.textContent).toContain('"broken.json"');
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getAllByText(/This file is not valid JSON/)).toHaveLength(1);
  });

  it("says a host's drag shows only what is dropped, and imports no file (plugin spec §10)", async () => {
    const read = vi.fn(() => ({ notes: ["a.md"], folders: [] }));
    const undo = setHost({ ...browserHost, kind: "obsidian", drops: { canRead: () => true, read } });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      render(<SceneDatasetDropTarget />);
      await act(async () => {
        window.dispatchEvent(fileDragEvent("dragenter"));
        window.dispatchEvent(fileDragEvent("dragover"));
      });
      expect(screen.getByText("Drop to show only these in the Scene")).toBeTruthy();
      expect(screen.queryByText("Drop a graph file or a folder to explore it")).toBeNull();
      await act(async () => {
        window.dispatchEvent(fileDragEvent("drop", [new File([GRAPH_JSON], "graph.json")]));
      });
      expect(read).toHaveBeenCalledTimes(1);
      expect(screen.queryByText("Drop to show only these in the Scene")).toBeNull();
      expect(useImportedDatasetStore.getState().datasets.size).toBe(0);
    } finally {
      warn.mockRestore();
      undo();
    }
  });
});
