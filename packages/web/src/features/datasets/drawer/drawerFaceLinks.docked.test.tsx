// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: false }));

vi.mock("@/features/scene/SceneSurface", async () => {
  const React = await import("react");
  return { SceneSurface: () => React.createElement("div", { "data-testid": "scene-surface" }) };
});

// Light built-in Panels, and the real Datasets faces: their links are what is under test.
vi.mock("@/features/scene/dock/panelRegistry", async (importOriginal) => {
  const { DRAWER_PANELS } = await importOriginal<typeof import("@/features/scene/dock/panelRegistry")>();
  return (await import("@/features/scene/dock/__fixtures__/testPanelRegistry")).testPanelRegistry(
    [
      ["node-details", "Inspector"],
      ["hierarchy-explorer", "Scene Queries"],
    ],
    "",
    DRAWER_PANELS,
  );
});

import { useDatasetsDrawerStore } from "./datasetsDrawerStore";

// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useGraphStore } from "@/entities/brain/store";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { importGraphFile } from "@/features/datasets/model/importGraph";
import { dockApiForTests, DockedSceneLayout } from "@/features/scene/dock/DockedSceneLayout";
import { useDockStore } from "@/features/scene/dock/dockStore";
import { useLayoutStore } from "@/features/scene/dock/layoutStore";
import { openPanel } from "@/features/scene/dock/panelCommands";
import { panelElementId } from "@/features/scene/dock/panelIds";
import { resetSceneProbe } from "@/features/scene/dock/sceneProbe";
import { queryClient } from "@/shared/api/queryClient";

/** A file of Graphify's shape, so the Graphify Connector reads it and its library entry lists it. */
const GRAPHIFY_JSON = JSON.stringify({
  nodes: [
    { id: "a", label: "Alpha", file_type: "code", community: 0, community_name: "Core" },
    { id: "b", label: "Beta", file_type: "code", community: 0, community_name: "Core" },
  ],
  links: [{ source: "a", target: "b", relation: "calls", confidence: "EXTRACTED" }],
});

const renderDock = () => {
  render(<DockedSceneLayout sourceId="" />, { wrapper: MemoryRouter });
  const api = dockApiForTests();
  if (!api) throw new Error("dockview never became ready");
  act(() => api.layout(1200, 800));
  return api;
};

/** A Panel's root, by the id `PanelContent` gives it. */
const panelRoot = (id: "datasets" | "connector-library") => {
  const root = document.getElementById(panelElementId(id));
  if (!root) throw new Error(`no ${id} Panel on screen`);
  return within(root);
};

/**
 * The Datasets faces' links between each other, driven through the real Panels in the real dock.
 * The top bar's Datasets button opens the Datasets Panel straight through the seam, so the drawer
 * store is still closed when a link inside it asks for the other face: the link alone must open it.
 */
describe("the Datasets faces' links between their Panels (spec R13)", () => {
  beforeAll(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });
  beforeEach(() => {
    resetSceneProbe();
    useNamedQueryStore.getState().clear();
    useSceneDataSourceStore.getState().clearAll();
    useGraphStore.getState().resetScene();
    useImportedDatasetStore.getState().clear();
    queryClient.clear();
    useDockStore.setState({ api: null, pending: [] });
    useDatasetsDrawerStore.setState({
      open: false,
      face: "scene",
      openedSourceId: null,
      openedEntryId: null,
      libraryPaneDismissed: false,
      markedSourceIds: [],
      picks: 0,
    });
    localStorage.clear();
    useLayoutStore.setState({ active: null, current: null, kept: {} });
  });
  afterEach(cleanup);

  it("opens the Connector library Panel from the Datasets Panel's \"See what can be added\"", () => {
    const api = renderDock();
    // The top bar's Datasets button.
    act(() => openPanel("datasets"));
    expect(useDatasetsDrawerStore.getState().open).toBe(false);

    fireEvent.click(panelRoot("datasets").getByRole("button", { name: "See what can be added" }));

    expect(api.getPanel("connector-library")).toBeDefined();
    expect(panelRoot("connector-library").getByRole("button", { name: "Graphify" })).toBeTruthy();
  });

  it("opens the Connector library Panel again on a second click after its Panel was closed", () => {
    const api = renderDock();
    act(() => openPanel("datasets"));
    const link = () => panelRoot("datasets").getByRole("button", { name: "See what can be added" });

    fireEvent.click(link());
    expect(api.getPanel("connector-library")).toBeDefined();
    // The person closes the Connector library Panel with its own control; the Datasets Panel stays.
    act(() => api.getPanel("connector-library")?.api.close());
    expect(api.getPanel("connector-library")).toBeUndefined();
    expect(api.getPanel("datasets")).toBeDefined();

    fireEvent.click(link());
    expect(api.getPanel("connector-library")).toBeDefined();
  });

  it("opens the Datasets Panel on a Dataset from its link in a Connector library entry's pane", async () => {
    const graph = await act(() => importGraphFile({ name: "graph.json", text: GRAPHIFY_JSON }));
    useDatasetsDrawerStore.setState({ open: false, markedSourceIds: [] });
    const api = renderDock();
    act(() => openPanel("connector-library"));
    act(() => api.getPanel("datasets")?.api.close());

    fireEvent.click(panelRoot("connector-library").getByRole("button", { name: "Graphify" }));
    const entry = screen.getByRole("region", { name: "Graphify, in the Connector library" });
    fireEvent.click(within(entry).getByRole("button", { name: graph.sourceName }));

    expect(api.getPanel("datasets")).toBeDefined();
    expect(useDatasetsDrawerStore.getState().openedSourceId).toBe(graph.sourceId);
    expect(screen.getByRole("region", { name: `${graph.sourceName}, in the Scene` })).toBeTruthy();
  });
});
