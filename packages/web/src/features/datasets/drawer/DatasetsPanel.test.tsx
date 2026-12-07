// @vitest-environment jsdom
import { act, cleanup, fireEvent, render as renderBare, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/scene/dock/panelCommands", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/scene/dock/panelCommands")>();
  return { ...actual, closePanelById: vi.fn() };
});

import { useDatasetsDrawerStore } from "./datasetsDrawerStore";
import { DatasetsPanel } from "./DatasetsPanel";

// Registers the static connectors, as `main.tsx` does at boot.
import "@/entities/query/lib/connectors";
import type { ImportedDataset } from "@/entities/query/lib/importedConnector/datasetGraph";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { closePanelById } from "@/features/scene/dock/panelCommands";

const render = (ui: ReactElement) => renderBare(ui, { wrapper: MemoryRouter });

const rowNamed = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name} `) });

beforeEach(() => {
  vi.mocked(closePanelById).mockClear();
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useImportedDatasetStore.getState().clear();
  useDatasetsDrawerStore.setState({
    open: true,
    face: "scene",
    openedSourceId: null,
    openedEntryId: null,
    libraryPaneDismissed: false,
    markedSourceIds: [],
    picks: 0,
  });
  act(() => {
    useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata");
    useSceneDataSourceStore.getState().attachSource("wd-2", "Scholia", "wikidata");
  });
});

afterEach(cleanup);

describe("DatasetsPanel (R13)", () => {
  it("carries the tour anchor the Datasets beat points at (R20)", () => {
    const { container } = render(<DatasetsPanel />);
    expect(container.querySelector('[data-tour-anchor="datasets-panel"]')).not.toBeNull();
  });

  it("lists the Datasets in the Scene, with no heading or close button of its own", () => {
    render(<DatasetsPanel />);
    expect(within(screen.getByRole("list")).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByRole("heading", { name: "Datasets" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Close Datasets" })).toBeNull();
  });

  it("opens a Dataset's pane in the Panel's place, and its close brings the list and the focus back", () => {
    render(<DatasetsPanel />);
    const wikidata = rowNamed("Wikidata");
    fireEvent.click(wikidata);

    const pane = screen.getByRole("region", { name: "Wikidata, in the Scene" });
    expect(within(pane).getByRole("heading", { name: "Wikidata" })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Datasets" })).toBeNull();
    expect(screen.queryAllByRole("listitem").filter((item) => item.hasAttribute("data-dataset-row"))).toHaveLength(0);

    fireEvent.click(within(pane).getByRole("button", { name: "Back to In the Scene" }));
    expect(screen.queryByRole("region", { name: "Wikidata, in the Scene" })).toBeNull();
    expect(document.activeElement).toBe(rowNamed("Wikidata").closest("[data-pane-opener]") ?? rowNamed("Wikidata"));
  });

  it("forgets a pane whose Dataset left the Scene, so the list shows again", () => {
    render(<DatasetsPanel />);
    fireEvent.click(rowNamed("Wikidata"));
    expect(screen.getByRole("region", { name: "Wikidata, in the Scene" })).toBeTruthy();

    act(() => useSceneDataSourceStore.getState().detachSource("wd-1"));
    expect(screen.queryByRole("region", { name: "Wikidata, in the Scene" })).toBeNull();
    expect(useDatasetsDrawerStore.getState().openedSourceId).toBeNull();
    expect(screen.getByText("Scholia")).toBeTruthy();
  });

  it("closes the Panel through the seam from the pane's close-the-drawer action", () => {
    render(<DatasetsPanel />);
    fireEvent.click(rowNamed("Wikidata"));
    fireEvent.click(screen.getByRole("button", { name: "Close Datasets" }));
    expect(closePanelById).toHaveBeenCalledWith("datasets");
  });

  it("closes only its own pane when the other face has one too (Escape inside the pane)", () => {
    render(<DatasetsPanel />);
    fireEvent.click(rowNamed("Wikidata"));
    // The Library Panel's pick moved the store to the Library face.
    act(() => useDatasetsDrawerStore.getState().openEntry("connector:graphify"));
    fireEvent.keyDown(screen.getByRole("region", { name: "Wikidata, in the Scene" }), { key: "Escape" });
    expect(useDatasetsDrawerStore.getState().openedSourceId).toBeNull();
    expect(useDatasetsDrawerStore.getState().openedEntryId).toBe("connector:graphify");
  });

  it("takes the keyboard to the pane in the Panel's own document when it is popped out", () => {
    const popoutDocument = document.implementation.createHTMLDocument("popout");
    const host = popoutDocument.createElement("div");
    popoutDocument.body.appendChild(host);
    renderBare(<DatasetsPanel />, { container: host, wrapper: MemoryRouter });

    // The popout document has no window of its own: a pick comes through the store, as a click does,
    // and jsdom focuses nothing there, so the call to `focus` is what is watched.
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    act(() => useDatasetsDrawerStore.getState().toggleDataset("wd-1"));
    // Role queries need a window; the pane is the Panel's `data-pane` section.
    const pane = host.querySelector("[data-pane=push]");
    expect(pane?.getAttribute("aria-label")).toBe("Wikidata, in the Scene");
    expect(focus.mock.contexts).toContain(pane);
    focus.mockRestore();
  });

  it("lists a file opened from a folder under the folder's row, not as a row of its own (065)", () => {
    const dataset = (id: string, name: string, extra: Partial<ImportedDataset> = {}) =>
      ({
        id,
        name,
        files: [],
        stats: { nodeCount: 1, linkCount: 0 },
        readWith: { id: "obsidian", name: "Obsidian" },
        ...extra,
      }) as unknown as ImportedDataset;
    act(() => {
      useImportedDatasetStore.getState().add(dataset("imported-vault-1", "Vault · project"));
      useImportedDatasetStore
        .getState()
        .add(dataset("imported-graph-2", "graph", { openedFrom: { datasetId: "imported-vault-1", path: "data/graph.json" } as ImportedDataset["openedFrom"] }));
      useSceneDataSourceStore.getState().attachSource("imported-vault-1", "Vault · project", "imported");
      useSceneDataSourceStore.getState().attachSource("imported-graph-2", "graph", "imported");
    });
    render(<DatasetsPanel />);

    const nested = screen.getByRole("list", { name: "Opened from Vault · project" });
    expect(within(nested).getByRole("button", { name: /^graph / })).toBeTruthy();
    // The Panel's own list has the folder's row, and no row of the opened file beside it.
    const [top] = screen.getAllByRole("list");
    const ownRows = [...top!.children].filter((item) => item.hasAttribute("data-dataset-row"));
    expect(ownRows.map((item) => within(item as HTMLElement).getAllByRole("button")[0]!.textContent)).toEqual([
      expect.stringMatching(/^Wikidata/),
      expect.stringMatching(/^Scholia/),
      expect.stringMatching(/^Vault · project/),
    ]);
    // The nested list follows its folder's row.
    expect(rowNamed("Vault · project").closest("li")!.nextElementSibling!.contains(nested)).toBe(true);
  });
});
