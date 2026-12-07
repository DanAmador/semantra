// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { DockviewApi, type SerializedDockview } from "dockview-react";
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
import { chooseLayout, resetActiveLayout } from "./namedLayouts";
import { openPanel } from "./panelCommands";
import { resetSceneProbe } from "./sceneProbe";
import { thinSideCap } from "./thinSide";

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

describe("DockedSceneLayout: minimum widths", () => {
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

  // F6: the Thin side group opened at 0.85 of the width, a kept one kept its old width, and a resize never re-clamped.
  describe("the Thin side group's width (F6)", () => {
    const thinSide = (api: DockviewApi) => api.getEdgeGroup("right")!;
    /** The whole layout's width: the grid's and the side group's slot. */
    const layoutWidth = (api: DockviewApi) => api.width + thinSide(api).width;
    /** The side group's slot is laid out on a microtask after a resize. */
    const settle = () =>
      act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

    it("opens at no more than half a narrow layout, and never under the least a Panel gets", () => {
      const api = renderDock();
      act(() => api.layout(400, 800));
      act(() => chooseLayout("thin"));
      act(() => openPanel("node-details"));
      expect(thinSide(api).isCollapsed()).toBe(false);
      expect(thinSide(api).width).toBe(240);

      act(() => api.layout(600, 800));
      act(() => chooseLayout("explore"));
      useLayoutStore.getState().reset("thin");
      act(() => chooseLayout("thin"));
      act(() => openPanel("node-details"));
      expect(thinSide(api).width).toBe(300);
      expect(layoutWidth(api)).toBe(600);
    });

    it("opens at its full width in a wide layout", () => {
      const api = renderDock();
      act(() => chooseLayout("thin"));
      act(() => openPanel("node-details"));
      expect(thinSide(api).width).toBe(360);
    });

    it("shrinks to half the layout when the window narrows under it", async () => {
      const api = renderDock();
      act(() => chooseLayout("thin"));
      act(() => openPanel("node-details"));
      expect(thinSide(api).width).toBe(360);
      act(() => api.layout(500, 800));
      await settle();
      expect(thinSide(api).width).toBe(250);
    });

    it("unfolds at no more than half the layout after the window narrowed while it was folded", () => {
      const api = renderDock();
      act(() => chooseLayout("thin"));
      act(() => api.layout(500, 800));
      act(() => openPanel("physics"));
      expect(thinSide(api).isCollapsed()).toBe(false);
      expect(thinSide(api).width).toBe(250);
    });

    it("loads a kept Thin arrangement at no more than half a narrower layout", () => {
      const api = renderDock();
      act(() => chooseLayout("thin"));
      act(() => openPanel("node-details"));
      act(() => thinSide(api).setSize({ width: 500 }));
      expect(thinSide(api).width).toBe(500);
      act(() => chooseLayout("explore"));
      expect(useLayoutStore.getState().kept.thin?.edgeGroups?.right?.size).toBe(
        500,
      );

      act(() => api.layout(600, 800));
      act(() => chooseLayout("thin"));
      expect(api.getPanel("node-details")?.api.location.type).toBe("edge");
      expect(thinSide(api).isCollapsed()).toBe(false);
      expect(thinSide(api).width).toBe(300);
    });

    it("keeps a width the person dragged past half, while the Scene keeps 240 px (scene-ux R19)", async () => {
      const api = renderDock();
      act(() => chooseLayout("thin"));
      act(() => openPanel("node-details"));
      expect(layoutWidth(api)).toBe(1200);

      act(() => thinSide(api).setSize({ width: 800 }));
      await settle();
      expect(thinSide(api).width).toBe(800);

      act(() => thinSide(api).setSize({ width: 1100 }));
      await settle();
      expect(thinSide(api).width).toBeLessThanOrEqual(960);
      expect(layoutWidth(api) - thinSide(api).width).toBeGreaterThanOrEqual(
        240,
      );
    });

    it("keeps a dragged width through folding and unfolding it (scene-ux R19)", async () => {
      const api = renderDock();
      act(() => chooseLayout("thin"));
      act(() => openPanel("node-details"));
      act(() => thinSide(api).setSize({ width: 800 }));
      await settle();

      act(() => thinSide(api).collapse());
      await settle();
      act(() => openPanel("node-details"));
      await settle();
      expect(thinSide(api).isCollapsed()).toBe(false);
      expect(thinSide(api).width).toBe(800);
    });

    it("fits a dragged group back to half when a new layout width arrives (scene-ux R19)", async () => {
      const api = renderDock();
      act(() => chooseLayout("thin"));
      act(() => openPanel("node-details"));
      act(() => thinSide(api).setSize({ width: 800 }));
      await settle();

      act(() => api.layout(1000, 800));
      await settle();
      expect(thinSide(api).width).toBe(360);
    });

    it("caps a dragged width at the layout less the 240 px the Scene keeps, and never under 240 px (scene-ux R19)", () => {
      expect(thinSideCap(1200)).toBe(960);
      expect(thinSideCap(1000)).toBe(760);
      expect(thinSideCap(400)).toBe(240);
    });
  });

  it("leaves the Scene the larger share of a 1024 px layout in Query, no side Panel under 240 px (scene-ux R20)", () => {
    const api = renderDock();
    act(() => api.layout(1024, 800));
    act(() => chooseLayout("query"));
    const queries = panelOf(api, "hierarchy-explorer").group.width;
    const datasets = panelOf(api, "datasets").group.width;
    // They ask for 340 and 392.
    expect(queries).toBeLessThan(340);
    expect(datasets).toBeLessThan(392);
    expect(Math.min(queries, datasets)).toBeGreaterThanOrEqual(240);
    // 240 + 246 of Panels leave a 538 px Scene: the larger share, to the pixel (R20).
    expect(queries).toBe(240);
    expect(datasets).toBe(246);
    expect(panelOf(api, "scene").group.width).toBe(538);
  });

  // Ticket 131: a side Panel never takes the Scene under half the layout.
  it("leaves the Scene at least half of a 1024 px layout with Scene Queries and the Inspector opened", () => {
    const api = renderDock();
    act(() => api.layout(1024, 800));
    openSides();
    expect(panelOf(api, "scene").group.width).toBeGreaterThanOrEqual(512);
    for (const panel of api.panels)
      expect([panel.id, panel.group.width >= 240]).toEqual([panel.id, true]);
  });

  // scene-ux 088: a third and a fourth Panel opened beside the Scene squeezed the Inspector to 100 px.
  it("opens a third side Panel in a column and stacks a fourth, no Panel under 240 px (scene-ux 088)", () => {
    const api = renderDock();
    act(() => api.layout(1440, 900));
    act(() => resetActiveLayout());
    const check = () => {
      for (const panel of api.panels)
        expect([panel.id, panel.group.width >= 240]).toEqual([panel.id, true]);
    };
    act(() => openPanel("datasets"));
    check();
    // A column of its own: the Scene keeps a third of the layout.
    expect(panelOf(api, "datasets").group.panels).toHaveLength(1);
    expect(panelOf(api, "scene").group.width).toBeGreaterThanOrEqual(480);
    act(() => openPanel("connector-library"));
    check();
    // No room for a fourth: the Connector library joins Datasets' column as a tab, the Scene untouched.
    expect(panelOf(api, "connector-library").group).toBe(
      panelOf(api, "datasets").group,
    );
    expect(panelOf(api, "scene").group.width).toBeGreaterThanOrEqual(480);
  });

  it("stacks a side Panel as a tab when its own column would leave the Scene under 240 px (scene-ux 088)", () => {
    const api = renderDock();
    act(() => api.layout(1000, 900));
    act(() => resetActiveLayout());
    for (const id of ["datasets", "connector-library"]) {
      act(() => openPanel(id as "datasets"));
      expect(panelOf(api, "scene").group.width).toBeGreaterThanOrEqual(240);
      for (const panel of api.panels)
        expect([id, panel.id, panel.group.width >= 240]).toEqual([
          id,
          panel.id,
          true,
        ]);
    }
    // A Scene a third of 1000 px leaves no room for a third column: the Connector library is a tab, not a column.
    expect(
      panelOf(api, "connector-library").group.panels.length,
    ).toBeGreaterThan(1);
  });

  it("holds the minimums for a kept Layout that was saved without them (scene-ux 088)", () => {
    const api = renderDock();
    act(() => api.layout(1440, 900));
    act(() => resetActiveLayout());
    act(() => openPanel("datasets"));
    const kept = JSON.parse(JSON.stringify(api.toJSON())) as SerializedDockview;
    act(() => loadLayoutJson(api, kept, () => true));
    act(() => openPanel("connector-library"));
    for (const panel of api.panels)
      expect([panel.id, panel.group.width >= 240]).toEqual([panel.id, true]);
  });
});
