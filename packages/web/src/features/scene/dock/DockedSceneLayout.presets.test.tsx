// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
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
import { LAYOUT_STORAGE_KEY, useLayoutStore } from "./layoutStore";
import { loadLayoutJson } from "./loadLayout";
import { chooseLayout, resetActiveLayout } from "./namedLayouts";
import { isPanelVisibleNow, openPanel, togglePanel } from "./panelCommands";
import { resetSceneProbe, sceneProbe } from "./sceneProbe";

import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { useDevModeStore } from "@/shared/config/devMode";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";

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

/** dockview announces a layout change on a microtask; then the autosave debounce (300 ms, spec §7) runs. */
const settleAutosave = () =>
  act(async () => {
    await Promise.resolve();
    vi.advanceTimersByTime(300);
  });

describe("DockedSceneLayout: named Layouts", () => {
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
    vi.restoreAllMocks();
  });

  const ids = (api: DockviewApi) => api.panels.map((panel) => panel.id).sort();

  // Thin lists every offered Panel except the Timeline, which joins on demand (scene-ux F2): an
  // often-empty tab is not worth the narrowest Layout's one side group.
  it("Thin leaves the Scene and folds every offered Panel but the Timeline into one side group, the dev-only two apart", () => {
    const api = renderDock();
    act(() => chooseLayout("thin"));
    expect(ids(api)).toEqual([
      "connector-library",
      "datasets",
      "hierarchy-explorer",
      "node-details",
      "physics",
      "scene",
    ]);
    const group = api.getEdgeGroup("right");
    expect(group?.id).toBe("thin-side");
    expect(group?.isCollapsed()).toBe(true);
    for (const id of ids(api).filter((panel) => panel !== "scene")) {
      expect(panelOf(api, id).api.location.type).toBe("edge");
    }
    expect(panelOf(api, "scene").api.location.type).toBe("grid");
    expect(sceneProbe().mounts).toBe(1);
  });

  // ui-audit/363: a new Obsidian pane starts with Inspector and Queries only; Datasets, Library and
  // Physics join the side strip while open, and a layout somebody already changed is kept.
  it("gives a new Obsidian pane only Inspector and Queries as side icons, adds others while open, and keeps a changed layout (ui-audit/363)", async () => {
    const restoreHost = setHost({ ...browserHost, kind: "obsidian", preferredLayout: "thin" });
    try {
      vi.useFakeTimers();
      const api = renderDock();
      expect(ids(api)).toEqual(["hierarchy-explorer", "node-details", "scene"]);
      const group = api.getEdgeGroup("right");
      expect(group?.id).toBe("thin-side");
      expect(group?.isCollapsed()).toBe(true);
      expect(document.querySelectorAll("[data-thin-rail-tab]")).toHaveLength(2);

      // Opening Physics adds its side icon while open, and autosaves the changed layout.
      act(() => openPanel("physics"));
      expect(panelOf(api, "physics").group.id).toBe("thin-side");
      expect(document.querySelectorAll("[data-thin-rail-tab]")).toHaveLength(3);
      await settleAutosave();
      expect(useLayoutStore.getState().kept.thin).toBeDefined();

      // Reopening the pane keeps the changed layout instead of resetting to two icons.
      cleanup();
      const reopened = renderDock();
      expect(ids(reopened)).toEqual(["hierarchy-explorer", "node-details", "physics", "scene"]);
      expect(document.querySelectorAll("[data-thin-rail-tab]")).toHaveLength(3);
    } finally {
      restoreHost();
    }
  });

  // scene-ux R10: a strip across the Scene's foot, the Scene's width, never under the Inspector.
  it("opens the Timeline below the Scene, across its width", () => {
    const api = renderDock();
    act(() => openPanel("node-details"));
    act(() => openPanel("timeline"));
    const timeline = panelOf(api, "timeline").group;
    const scene = panelOf(api, "scene").group;
    const inspector = panelOf(api, "node-details").group;
    expect(timeline).not.toBe(scene);
    expect(timeline.api.location.type).toBe("grid");
    expect(timeline.height).toBe(196);
    expect(scene.height).toBe(800 - 196);
    expect(timeline.width).toBe(scene.width);
    // The Inspector keeps the full height beside both.
    expect(inspector.height).toBe(800);
    expect(isPanelVisibleNow("timeline")).toBe(true);
  });

  it("opens the Timeline by default in no Layout, Thin included", () => {
    const api = renderDock();
    for (const name of ["explore", "query", "inspect", "thin"] as const) {
      act(() => chooseLayout(name));
      expect(api.getPanel("timeline")).toBeUndefined();
    }
  });

  // scene-ux F1: R11's automatic open must not squeeze a 300 px Obsidian pane's Scene by unfolding the group.
  it("adds the Timeline to Thin's side group without unfolding it when asked not to", () => {
    const api = renderDock();
    act(() => chooseLayout("thin"));
    expect(api.getEdgeGroup("right")?.isCollapsed()).toBe(true);
    act(() => openPanel("timeline", { unfold: false }));
    const timeline = panelOf(api, "timeline");
    expect(timeline.api.location.type).toBe("edge");
    expect(timeline.group.id).toBe("thin-side");
    expect(api.getEdgeGroup("right")?.isCollapsed()).toBe(true);
    expect(isPanelVisibleNow("timeline")).toBe(false);
    // A Panel the user asks for opens it as before.
    act(() => openPanel("timeline"));
    expect(api.getEdgeGroup("right")?.isCollapsed()).toBe(false);
    expect(isPanelVisibleNow("timeline")).toBe(true);
  });

  it("leaves a folded Thin side group folded when asked not to unfold an open Timeline", () => {
    const api = renderDock();
    act(() => chooseLayout("thin"));
    act(() => openPanel("timeline"));
    act(() => api.getEdgeGroup("right")!.collapse());
    act(() => openPanel("timeline", { unfold: false }));
    expect(api.getEdgeGroup("right")?.isCollapsed()).toBe(true);
  });

  it("opens the Timeline in Thin's side group, unfolded on it", () => {
    const api = renderDock();
    act(() => chooseLayout("thin"));
    act(() => openPanel("timeline"));
    const timeline = panelOf(api, "timeline");
    expect(timeline.api.location.type).toBe("edge");
    expect(timeline.group.id).toBe("thin-side");
    expect(api.getEdgeGroup("right")?.isCollapsed()).toBe(false);
    expect(timeline.api.isActive).toBe(true);
  });

  it("opening a Panel in Thin unfolds the side group on it", () => {
    const api = renderDock();
    act(() => chooseLayout("thin"));
    act(() => openPanel("physics"));
    expect(api.getEdgeGroup("right")?.isCollapsed()).toBe(false);
    expect(panelOf(api, "physics").api.isActive).toBe(true);
  });

  // F1: a folded edge group's active Panel says it is visible, and folding fires no layout change.
  it("counts a folded Thin side group's Panels as not visible, and follows it folding and unfolding", () => {
    const api = renderDock();
    act(() => chooseLayout("thin"));
    expect(api.getEdgeGroup("right")?.isCollapsed()).toBe(true);
    expect(useDockStore.getState().visiblePanelIds).not.toContain(
      "node-details",
    );
    expect(isPanelVisibleNow("node-details")).toBe(false);

    // The toolbar's toggle unfolds a folded active tab instead of closing it.
    act(() => togglePanel("node-details"));
    expect(api.getPanel("node-details")).toBeDefined();
    expect(api.getEdgeGroup("right")?.isCollapsed()).toBe(false);
    expect(useDockStore.getState().visiblePanelIds).toContain("node-details");
    expect(isPanelVisibleNow("node-details")).toBe(true);

    act(() => api.getEdgeGroup("right")!.collapse());
    expect(useDockStore.getState().visiblePanelIds).not.toContain(
      "node-details",
    );
    act(() => api.getEdgeGroup("right")!.expand());
    expect(useDockStore.getState().visiblePanelIds).toContain("node-details");
  });

  it("autosaves the Thin side group folding", async () => {
    vi.useFakeTimers();
    const api = renderDock();
    act(() => chooseLayout("thin"));
    act(() => openPanel("node-details"));
    await settleAutosave();
    expect(
      useLayoutStore.getState().kept.thin?.edgeGroups?.right?.collapsed,
    ).toBeFalsy();

    act(() => api.getEdgeGroup("right")!.collapse());
    await settleAutosave();
    expect(
      useLayoutStore.getState().kept.thin?.edgeGroups?.right?.collapsed,
    ).toBe(true);
  });

  // scene-ux 097: stacked in a 313 px group, 'Connector library' was cut to 'Connector librar'.
  it("titles the Connector library's tab with a whole short word, new and from a kept Layout (scene-ux 097)", () => {
    const api = renderDock();
    act(() => api.layout(1440, 900));
    act(() => resetActiveLayout());
    act(() => openPanel("datasets"));
    act(() => openPanel("connector-library"));
    expect(panelOf(api, "connector-library").title).toBe("Library");
    expect(panelOf(api, "datasets").title).toBe("Datasets");
    const kept = JSON.parse(JSON.stringify(api.toJSON())) as SerializedDockview;
    // A Layout kept before the short title still carries the long one.
    kept.panels["connector-library"].title = "Connector library";
    act(() => loadLayoutJson(api, kept, () => true));
    expect(panelOf(api, "connector-library").title).toBe("Library");
  });

  // scene-ux 099: axe `nested-interactive` on every dock tab (a close button inside role=tab), and
  // `landmark-unique` (dockview's group region and the Panel's own section shared a name).
  describe("a Panel's tab (scene-ux 099)", () => {
    const openThree = () => {
      const api = renderDock();
      act(() => api.layout(1440, 900));
      act(() => resetActiveLayout());
      act(() => openPanel("datasets"));
      act(() => openPanel("timeline"));
      return api;
    };
    const tabOf = (id: string) =>
      document.querySelector<HTMLElement>(
        `[role="tab"][data-tab-panel-id="${id}"]`,
      )!;

    it("holds no button, link or focusable control inside any role=tab", () => {
      openThree();
      const tabs = document.querySelectorAll('[role="tab"]');
      expect(tabs.length).toBeGreaterThan(1);
      for (const tab of tabs) {
        expect(
          tab.querySelectorAll(
            'button, a[href], input, select, textarea, [role="button"], [tabindex]',
          ),
        ).toHaveLength(0);
      }
    });

    it("gives no two regions the same name", () => {
      openThree();
      const names = [
        ...document.querySelectorAll(
          'section[aria-label], [role="region"][aria-label]',
        ),
      ].map((region) => region.getAttribute("aria-label"));
      expect(names.length).toBeGreaterThan(1);
      expect(new Set(names).size).toBe(names.length);
    });

    it("closes the Panel by the X, by Delete on the focused tab and by a middle click", () => {
      const api = openThree();
      fireEvent.click(
        tabOf("datasets").querySelector(".dv-default-tab-action")!,
      );
      expect(api.getPanel("datasets")).toBeUndefined();

      act(() => openPanel("physics"));
      const physics = tabOf("physics");
      expect(physics.hasAttribute("aria-keyshortcuts")).toBe(false);
      physics.focus();
      fireEvent.keyDown(physics, { key: "Delete" });
      expect(api.getPanel("physics")).toBeUndefined();

      const timeline = tabOf("timeline").querySelector(".dv-default-tab")!;
      fireEvent.pointerDown(timeline, { button: 1 });
      fireEvent.pointerUp(timeline, { button: 1 });
      expect(api.getPanel("timeline")).toBeUndefined();
    });
  });

  it("Query and Inspect build their presets for everyone, then Explore again (R31)", () => {
    const api = renderDock();
    act(() => chooseLayout("query"));
    // Scene Queries left for everyone (ticket 072), Datasets right of the Scene.
    expect(ids(api)).toEqual(["datasets", "hierarchy-explorer", "scene"]);
    expect(columns(api)).toEqual([
      ["hierarchy-explorer"],
      ["scene"],
      ["datasets"],
    ]);
    act(() => chooseLayout("inspect"));
    // The Inspector right, Datasets left with Scene Queries a tab behind it, no Graph Changes (F36, ticket 072).
    expect(ids(api)).toEqual([
      "datasets",
      "hierarchy-explorer",
      "node-details",
      "scene",
    ]);
    expect(api.getPanel("graph-changes")).toBeUndefined();
    expect(columns(api)).toEqual([
      ["datasets", "hierarchy-explorer"],
      ["scene"],
      ["node-details"],
    ]);
    expect(panelOf(api, "datasets").api.isVisible).toBe(true);
    expect(isPanelVisibleNow("hierarchy-explorer")).toBe(false);
    act(() => chooseLayout("explore"));
    expect(ids(api)).toEqual(["scene"]);
    expect(api.getEdgeGroup("right")).toBeUndefined();
    expect(useLayoutStore.getState().active).toBe("explore");
    expect(sceneProbe().mounts).toBe(1);
    expect(sceneProbe().unmounts).toBe(0);
  });

  it("with Developer tools on, Query adds Scene Queries left and Inspect puts Graph Changes under the Inspector (R31)", () => {
    useDevModeStore.setState({ devMode: true });
    const api = renderDock();
    act(() => chooseLayout("query"));
    expect(columns(api)).toEqual([
      ["hierarchy-explorer"],
      ["scene"],
      ["datasets"],
    ]);
    act(() => chooseLayout("inspect"));
    // Graph Changes sits under the Inspector, in the right-hand column.
    expect(columns(api)).toEqual([
      ["datasets", "hierarchy-explorer"],
      ["scene"],
      ["node-details", "graph-changes"],
    ]);
  });

  it("keeps a moved arrangement through a switch to another Layout and back", async () => {
    useDevModeStore.setState({ devMode: true });
    vi.useFakeTimers();
    const api = renderDock();
    act(() => openPanel("node-details"));
    act(() =>
      api.addFloatingGroup(panelOf(api, "node-details"), {
        width: 300,
        height: 300,
      }),
    );
    expect(panelOf(api, "node-details").api.location.type).toBe("floating");
    await settleAutosave();
    expect(useLayoutStore.getState().kept.explore).toBeDefined();

    act(() => chooseLayout("query"));
    expect(ids(api)).toEqual(["datasets", "hierarchy-explorer", "scene"]);
    await settleAutosave();
    // Nothing of Query was written into Explore, nor Explore into Query.
    act(() => chooseLayout("explore"));
    expect(panelOf(api, "node-details").api.location.type).toBe("floating");
    expect(api.getPanel("datasets")).toBeUndefined();
    expect(sceneProbe().mounts).toBe(1);
  });

  it("keeps an arrangement made a moment before the switch, before autosave ran", () => {
    vi.useFakeTimers();
    const api = renderDock();
    act(() => openPanel("node-details"));
    act(() =>
      api.addFloatingGroup(panelOf(api, "node-details"), {
        width: 300,
        height: 300,
      }),
    );
    act(() => chooseLayout("query"));
    act(() => chooseLayout("explore"));
    expect(panelOf(api, "node-details").api.location.type).toBe("floating");
  });

  // F9: unmounting (leaving the Scene, crossing to a phone) dropped a move made in the last 300 ms.
  it("saves a move made a moment before the layout goes, before autosave ran", async () => {
    vi.useFakeTimers();
    const api = renderDock();
    act(() => openPanel("node-details"));
    act(() =>
      api.addFloatingGroup(panelOf(api, "node-details"), {
        width: 300,
        height: 300,
      }),
    );
    // dockview announces the change on a microtask; the 300 ms debounce has not run.
    await act(async () => {
      await Promise.resolve();
    });
    expect(useLayoutStore.getState().kept.explore).toBeUndefined();
    cleanup();
    expect(JSON.stringify(useLayoutStore.getState().kept.explore)).toContain(
      "floating",
    );
  });

  it("Reset this layout goes back to how it ships and forgets what was kept", async () => {
    vi.useFakeTimers();
    const api = renderDock();
    act(() => openPanel("node-details"));
    act(() =>
      api.addFloatingGroup(panelOf(api, "node-details"), {
        width: 300,
        height: 300,
      }),
    );
    await settleAutosave();
    act(() => resetActiveLayout());
    expect(api.getPanel("node-details")).toBeUndefined();
    expect(panelOf(api, "scene").group.locked).toBe(true);
    expect(sceneProbe().mounts).toBe(1);
  });

  // Ticket 072: Scene Queries opens by default only where nothing was kept; a closed one stays closed.
  it("keeps a kept Layout that has no Scene Queries as it was kept", () => {
    const api = renderDock();
    openSides();
    act(() => api.getPanel("hierarchy-explorer")!.api.close());
    useLayoutStore.getState().keep("explore", api.toJSON());
    act(() => chooseLayout("query"));
    act(() => chooseLayout("explore"));
    expect(ids(api)).toEqual(["node-details", "scene"]);
  });

  // Ticket 072, fix round 1: a browser that kept Explore before Scene Queries opened by default gets it
  // on the left once (v0 to v1); a Layout kept after that with it closed stays closed (the test above).
  it("adds Scene Queries on the left of a Layout kept before v1, once", async () => {
    vi.useFakeTimers();
    const before = renderDock();
    openSides();
    act(() => before.getPanel("hierarchy-explorer")!.api.close());
    const keptBefore = before.toJSON();
    cleanup();
    localStorage.setItem(
      LAYOUT_STORAGE_KEY,
      JSON.stringify({
        state: { active: "explore", kept: { explore: keptBefore } },
        version: 0,
      }),
    );
    await act(async () => {
      await useLayoutStore.persist.rehydrate();
    });
    expect(useLayoutStore.getState().sceneQueriesDue).toEqual(["explore"]);

    const api = renderDock();
    expect(ids(api)).toEqual(["hierarchy-explorer", "node-details", "scene"]);
    expect(columns(api)[0]).toEqual(["hierarchy-explorer"]);
    expect(useLayoutStore.getState().sceneQueriesDue).toEqual([]);

    // Closed again and kept: it stays closed through a switch and back.
    act(() => api.getPanel("hierarchy-explorer")!.api.close());
    await settleAutosave();
    act(() => chooseLayout("query"));
    act(() => chooseLayout("explore"));
    expect(ids(api)).toEqual(["node-details", "scene"]);
  });

  // Fix round 2 (live on localhost): the Layout is built before autosave watches it, so the added Scene
  // Queries was never saved and the taken mark lost it on the next load. With no Layout chosen
  // (`active: null`), a kept Explore of Datasets | Scene | Inspector gets it as a tab beside Datasets,
  // in front, and the kept Layout names it once the autosave window has passed.
  it("saves the Scene Queries it adds to a v0 kept Layout, as a tab beside Datasets, and shows it after a reload", async () => {
    vi.useFakeTimers();
    const before = renderDock();
    act(() => chooseLayout("inspect"));
    act(() => before.getPanel("hierarchy-explorer")!.api.close());
    expect(columns(before)).toEqual([
      ["datasets"],
      ["scene"],
      ["node-details"],
    ]);
    const keptBefore = before.toJSON();
    cleanup();
    localStorage.clear();
    useLayoutStore.setState({
      active: null,
      current: null,
      kept: {},
      sceneQueriesDue: [],
    });
    localStorage.setItem(
      LAYOUT_STORAGE_KEY,
      JSON.stringify({
        state: { active: null, kept: { explore: keptBefore } },
        version: 0,
      }),
    );
    await act(async () => {
      await useLayoutStore.persist.rehydrate();
    });

    const api = renderDock();
    expect(columns(api)).toEqual([
      ["datasets", "hierarchy-explorer"],
      ["scene"],
      ["node-details"],
    ]);
    expect(isPanelVisibleNow("hierarchy-explorer")).toBe(true);
    await settleAutosave();
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    const persisted = JSON.parse(
      localStorage.getItem(LAYOUT_STORAGE_KEY) ?? "null",
    ) as {
      version: number;
      state: {
        kept: { explore?: { panels: Record<string, unknown> } };
        sceneQueriesDue: string[];
      };
    };
    expect(persisted.version).toBe(1);
    expect(Object.keys(persisted.state.kept.explore?.panels ?? {})).toContain(
      "hierarchy-explorer",
    );
    expect(persisted.state.sceneQueriesDue).toEqual([]);

    // A fresh load from what was persisted still shows it (a setState here would write over the storage).
    cleanup();
    await act(async () => {
      await useLayoutStore.persist.rehydrate();
    });
    const again = renderDock();
    expect(columns(again)).toEqual([
      ["datasets", "hierarchy-explorer"],
      ["scene"],
      ["node-details"],
    ]);
  });

  it("drops a dev-only Panel from a kept Layout while dev mode is off", () => {
    useDevModeStore.setState({ devMode: true });
    const api = renderDock();
    act(() => openPanel("seed"));
    expect(api.getPanel("seed")).toBeDefined();
    // Dev mode was on when this was kept; it is off now.
    useLayoutStore.getState().keep("explore", api.toJSON());
    useDevModeStore.setState({ devMode: false });
    act(() => chooseLayout("query"));
    act(() => chooseLayout("explore"));
    expect(api.getPanel("seed")).toBeUndefined();
    expect(ids(api)).toEqual(["scene"]);
  });

  it("builds a Layout once and autosaves on a StrictMode cycle", async () => {
    vi.useFakeTimers();
    const setCurrent = vi.spyOn(useLayoutStore.getState(), "setCurrent");
    render(
      <StrictMode>
        <DockedSceneLayout sourceId="" />
      </StrictMode>,
      { wrapper: MemoryRouter },
    );
    const api = readyDock();
    expect(setCurrent).toHaveBeenCalledTimes(1);
    expect(ids(api)).toEqual(["scene"]);
    expect(useDockStore.getState().api).toBe(api);
    expect(sceneProbe().mounts).toBe(1);

    act(() => openPanel("node-details"));
    act(() =>
      api.addFloatingGroup(panelOf(api, "node-details"), {
        width: 300,
        height: 300,
      }),
    );
    await settleAutosave();
    expect(useLayoutStore.getState().kept.explore).toBeDefined();
  });

  // F8: the Layout on screen is the one built, so autosave never writes into one that failed.
  it("puts Explore on screen, and says so, when the chosen Layout cannot be built", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(DockviewApi.prototype, "addEdgeGroup").mockImplementation(() => {
      throw new Error("no edge group");
    });
    useLayoutStore.setState({ active: "thin" });
    const api = renderDock();
    expect(ids(api)).toEqual(["scene"]);
    expect(useLayoutStore.getState()).toMatchObject({
      active: "thin",
      current: "explore",
    });
  });

  it("opens the Layout this browser chose, and Thin in a narrow pane with none chosen", () => {
    useLayoutStore.setState({ active: "inspect" });
    const wide = renderDock();
    expect(ids(wide)).toEqual([
      "datasets",
      "hierarchy-explorer",
      "node-details",
      "scene",
    ]);
    cleanup();
    useLayoutStore.setState({ active: null, current: null });
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(600);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
      width: 600,
    } as DOMRect);
    const narrow = renderDock();
    expect(narrow.getEdgeGroup("right")?.id).toBe("thin-side");
    expect(useLayoutStore.getState()).toMatchObject({
      active: null,
      current: "thin",
    });
  });
});
