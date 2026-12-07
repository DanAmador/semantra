// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { DockviewApi, type SerializedDockview } from "dockview-react";
import { StrictMode } from "react";
import { MemoryRouter } from "react-router-dom";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { dockApiForTests, DockedSceneLayout } from "./DockedSceneLayout";
import { useDockStore } from "./dockStore";
import { useLayoutStore } from "./layoutStore";
import { loadLayoutJson } from "./loadLayout";
import { applyNamedLayout, chooseLayout } from "./namedLayouts";
import { isPanelVisibleNow, openPanel } from "./panelCommands";
import { resetSceneProbe, sceneProbe } from "./sceneProbe";

import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { useDevModeStore } from "@/shared/config/devMode";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: false }));

vi.mock("@/features/scene/SceneSurface", async () => {
  const React = await import("react");
  const { noteSceneMount } = await import("./sceneProbe");
  return {
    SceneSurface: () => {
      const identity = React.useRef({});
      React.useEffect(() => noteSceneMount(identity.current), []);
      return React.createElement("div", { "data-testid": "scene-surface" });
    },
  };
});

vi.mock("@/features/scene/dock/panelRegistry", async () =>
  (
    await import("@/features/scene/dock/__fixtures__/testPanelRegistry")
  ).testPanelRegistry([
    ["node-details", "Inspector"],
    ["hierarchy-explorer", "Scene Queries"],
    ["timeline", "Timeline"],
    ["graph-changes", "Graph Changes"],
    ["physics", "Physics"],
    ["seed", "Seed"],
  ]),
);

const panelOf = (api: DockviewApi, id: string) => {
  const panel = api.getPanel(id);
  if (!panel) throw new Error(`no panel ${id}`);
  return panel;
};

const renderDock = (): DockviewApi => {
  render(<DockedSceneLayout sourceId="" />, { wrapper: MemoryRouter });
  return readyDock();
};

/** The Panels of each column, left to right; a column split top to bottom lists its Panels in that order. */
const columns = (api: DockviewApi): string[][] => {
  interface Node {
    type: string;
    data: { views: string[] } | Node[];
  }
  const views = (node: Node): string[] =>
    node.type === "leaf"
      ? (node.data as { views: string[] }).views
      : (node.data as Node[]).flatMap(views);
  const root = api.toJSON().grid.root as Node;
  return root.type === "leaf"
    ? [views(root)]
    : (root.data as Node[]).map(views);
};

/** Explore ships as the Scene alone (ticket 131): open the two Panels the older tests lean on. */
const openSides = () =>
  act(() => {
    openPanel("hierarchy-explorer");
    openPanel("node-details");
  });

const readyDock = (): DockviewApi => {
  const api = dockApiForTests();
  if (!api) throw new Error("dockview never became ready");
  act(() => api.layout(1200, 800));
  return api;
};

const sceneHostIsInItsSlot = () =>
  document.querySelector("[data-scene-slot] > [data-scene-host]") !== null;

/** The saved layout with a Panel this build does not have added beside the Inspector. */
const withMissingPanel = (
  saved: SerializedDockview,
  missing: string,
): SerializedDockview => {
  const copy = JSON.parse(JSON.stringify(saved)) as SerializedDockview & {
    grid: { root: { type: string; data: unknown } };
    panels: Record<string, unknown>;
  };
  const visit = (node: { type: string; data: unknown }): void => {
    if (node.type === "leaf") {
      const group = node.data as { views: string[] };
      if (group.views.includes("node-details")) group.views.push(missing);
      return;
    }
    for (const child of node.data as { type: string; data: unknown }[])
      visit(child);
  };
  visit(copy.grid.root);
  copy.panels[missing] = {
    id: missing,
    contentComponent: missing,
    title: "Gone",
  };
  return copy;
};

describe("DockedSceneLayout", () => {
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
    useDockStore.setState({ api: null, pending: [] });
    useDatasetsDrawerStore.setState({ open: false, face: "scene" });
    useDevModeStore.setState({ devMode: false });
    localStorage.clear();
    useLayoutStore.setState({
      active: null,
      current: null,
      kept: {},
      sceneQueriesDue: [],
    });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("builds Explore as a locked, headerless Scene alone when nothing was chosen or kept (ticket 131)", () => {
    const api = renderDock();
    const scene = panelOf(api, "scene");
    expect(scene.group.locked).toBe(true);
    expect(scene.group.header.hidden).toBe(true);
    expect(api.panels.map((panel) => panel.id)).toEqual(["scene"]);
    expect(columns(api)).toEqual([["scene"]]);
    expect(scene.group.width).toBe(1200);
    expect(isPanelVisibleNow("hierarchy-explorer")).toBe(false);
    // Starting in a Layout is not choosing one (R9).
    expect(useLayoutStore.getState()).toMatchObject({
      active: null,
      current: "explore",
    });
    expect(sceneProbe().mounts).toBe(1);
    expect(sceneHostIsInItsSlot()).toBe(true);
  });

  // Ticket 131: right-click, Explore opens the Inspector (openInspector), and nothing closes it after.
  it("opens the Inspector on Explore and leaves it open", () => {
    const api = renderDock();
    expect(api.getPanel("node-details")).toBeUndefined();
    act(() => openPanel("node-details"));
    expect(isPanelVisibleNow("node-details")).toBe(true);
    act(() => openPanel("hierarchy-explorer"));
    act(() => api.getPanel("hierarchy-explorer")!.api.close());
    expect(isPanelVisibleNow("node-details")).toBe(true);
  });

  it("gives a closed Panel's width back to the Scene, whichever Panel is left (ticket 131)", () => {
    const api = renderDock();
    openSides();
    const inspector = panelOf(api, "node-details").group.width;
    act(() => api.getPanel("hierarchy-explorer")!.api.close());
    // Closing Scene Queries grew the Inspector to half the window before.
    expect(panelOf(api, "node-details").group.width).toBe(inspector);
    expect(panelOf(api, "scene").group.width).toBe(1200 - inspector);
    act(() => api.getPanel("node-details")!.api.close());
    expect(panelOf(api, "scene").group.width).toBe(1200);
  });

  it("gives a closed Panel's width to the Scene while the Timeline is docked below it (ticket 131)", () => {
    const api = renderDock();
    openSides();
    act(() => openPanel("timeline"));
    const inspector = panelOf(api, "node-details").group.width;
    const sceneQueries = panelOf(api, "hierarchy-explorer").group.width;
    const scene = panelOf(api, "scene").group.width;
    act(() => api.getPanel("hierarchy-explorer")!.api.close());
    // The Timeline's old width was put back too, which shrank the Scene's column and grew the Inspector.
    expect(panelOf(api, "node-details").group.width).toBe(inspector);
    expect(panelOf(api, "scene").group.width).toBe(scene + sceneQueries);
  });

  it("keeps the Scene at least half the window with a Panel on each side and Datasets opened last (ticket 131)", () => {
    const api = renderDock();
    openSides();
    act(() => openPanel("datasets"));
    expect(panelOf(api, "scene").group.width).toBeGreaterThanOrEqual(600);
    // One column per side: Datasets joins Scene Queries' column.
    expect(panelOf(api, "datasets").group).toBe(
      panelOf(api, "hierarchy-explorer").group,
    );
    expect(columns(api)).toEqual([
      ["hierarchy-explorer", "datasets"],
      ["scene"],
      ["node-details"],
    ]);
  });

  it("shows the Datasets Panel when the drawer store asks, and closes the store with the Panel (R13)", () => {
    const api = renderDock();
    useDatasetsDrawerStore.setState({ open: false, face: "scene" });
    act(() => useDatasetsDrawerStore.getState().revealDatasets(["a"]));
    expect(api.getPanel("datasets")).toBeDefined();
    act(() => api.getPanel("datasets")!.api.close());
    expect(useDatasetsDrawerStore.getState().open).toBe(false);
  });

  it("opens the Datasets and Connector library Panels from the drawer store under StrictMode, as the dev app runs (R13)", () => {
    // main.tsx wraps the app in StrictMode: a simulated unmount/remount that dockview does not announce again.
    render(
      <StrictMode>
        <DockedSceneLayout sourceId="" />
      </StrictMode>,
      { wrapper: MemoryRouter },
    );
    const api = dockApiForTests();
    if (!api) throw new Error("dockview never became ready");
    act(() => api.layout(1200, 800));
    expect(useDockStore.getState().api).toBe(api);

    useDatasetsDrawerStore.setState({ open: false, face: "scene" });
    act(() => useDatasetsDrawerStore.getState().setOpen(true));
    expect(api.getPanel("datasets")).toBeDefined();
    expect(useDockStore.getState().pending).toEqual([]);

    act(() => useDatasetsDrawerStore.getState().showLibrary());
    expect(api.getPanel("connector-library")).toBeDefined();
  });

  // Live failure after the floating shell went: the top bar's button opens the Datasets Panel through
  // the seam and leaves the store closed, so a face switch asked the bridge for nothing.
  it("opens the Connector library Panel on showLibrary while the store is closed and the Datasets Panel open through the seam", () => {
    const api = renderDock();
    act(() => openPanel("datasets"));
    expect(useDatasetsDrawerStore.getState().open).toBe(false);
    act(() => useDatasetsDrawerStore.getState().showLibrary());
    expect(api.getPanel("connector-library")).toBeDefined();
    act(() => useDatasetsDrawerStore.getState().openDataset("a"));
    expect(api.getPanel("datasets")?.api.isActive).toBe(true);
  });

  it("keeps the Scene mounted through floating, moving, resizing, reloading and rebuilding", () => {
    // Two dev-only Panels to move about: they open only with Developer tools on (F5).
    useDevModeStore.setState({ devMode: true });
    const api = renderDock();
    const sceneHost = document.querySelector("[data-scene-host]");
    expect(sceneHost).not.toBeNull();
    act(() => {
      openPanel("graph-changes");
      openPanel("hierarchy-explorer");
    });
    act(() =>
      api.addFloatingGroup(panelOf(api, "graph-changes"), {
        width: 300,
        height: 300,
      }),
    );
    expect(panelOf(api, "graph-changes").group.api.location.type).toBe(
      "floating",
    );
    act(() =>
      panelOf(api, "hierarchy-explorer").group.api.moveTo({
        position: "bottom",
      }),
    );
    act(() => {
      api.layout(700, 500);
      api.layout(1600, 1000);
    });
    const saved = api.toJSON();
    act(() => api.fromJSON(saved, { reuseExistingPanels: true }));
    act(() => api.fromJSON(saved));
    // dockview recreates its Scene panel on a full fromJSON; the Scene's host element is the one that stays.
    expect(
      document.querySelector("[data-scene-slot] > [data-scene-host]"),
    ).toBe(sceneHost);
    act(() => applyNamedLayout(api, "explore"));
    expect(sceneProbe().mounts).toBe(1);
    expect(sceneProbe().unmounts).toBe(0);
    expect(sceneHostIsInItsSlot()).toBe(true);
    expect(document.querySelector("[data-scene-host]")).toBe(sceneHost);
  });

  it("loads a saved layout that names a Panel this build lacks", () => {
    const api = renderDock();
    openSides();
    const saved = withMissingPanel(api.toJSON(), "no-such-panel");
    let loaded = false;
    act(() => {
      loaded = loadLayoutJson(
        api,
        saved,
        (id) => id === "scene" || id === "node-details",
      );
    });
    expect(loaded).toBe(true);
    expect(api.getPanel("no-such-panel")).toBeUndefined();
    expect(api.getPanel("node-details")).toBeDefined();
    expect(panelOf(api, "scene").group.locked).toBe(true);
    expect(sceneProbe().mounts).toBe(1);
  });

  // R30, R31: the vault's Panels are deleted, and a Layout kept while they existed still loads.
  it("loads a kept Layout that names the deleted vault Panels, and the dev-only ones while Developer tools is off", () => {
    const api = renderDock();
    openSides();
    const kept = withMissingPanel(
      withMissingPanel(
        withMissingPanel(api.toJSON(), "vault-properties"),
        "vault-canvases",
      ),
      "graph-changes",
    );
    useLayoutStore.setState({ kept: { explore: kept } });
    act(() => chooseLayout("explore"));
    expect(api.panels.map((panel) => panel.id).sort()).toEqual([
      "hierarchy-explorer",
      "node-details",
      "scene",
    ]);
    expect(api.getPanel("vault-properties")).toBeUndefined();
    expect(api.getPanel("vault-canvases")).toBeUndefined();
    expect(api.getPanel("graph-changes")).toBeUndefined();
  });

  it("opens, after the Layout is built, a Panel asked for before the layout was ready", () => {
    openPanel("physics");
    expect(useDockStore.getState().pending).toEqual(["physics"]);
    const api = renderDock();
    expect(api.getPanel("physics")).toBeDefined();
    expect(api.getPanel("node-details")).toBeUndefined();
    expect(useDockStore.getState().pending).toEqual([]);
    expect(useDockStore.getState().openPanelIds).toContain("physics");
  });
});
