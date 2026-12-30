import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useDockStore } from "./dockStore";
import {
  backToGraph,
  closePanelById,
  isPanelOpenNow,
  isPanelSheetUp,
  isPanelVisibleNow,
  lowerPanels,
  openPanel,
  togglePanel,
} from "./panelCommands";
import { usePhoneSheetStore } from "./phone/phoneSheetStore";

import { useDevModeStore } from "@/shared/config/devMode";
import * as host from "@/shared/host/currentHost";

/** Just enough of DockviewApi for the seam. */
const fakeApi = ({ thin = false }: { thin?: boolean } = {}) => {
  const expand = vi.fn();
  const panels: {
    id: string;
    api: { isVisible: boolean; location: { type: string }; setActive: () => void; close: () => void };
    group: { api: { isCollapsed: () => boolean; expand: () => void } };
  }[] = [];
  const api = {
    panels,
    expand,
    getPanel: (id: string) => panels.find((panel) => panel.id === id),
    addPanel: vi.fn((options: { id: string; position?: { referenceGroup?: string } }) => {
      const inThin = options.position?.referenceGroup === "thin-side";
      const panel = {
        id: options.id,
        api: {
          isVisible: true,
          // openDocked reads it to tell a Panel in the Thin side group ("edge").
          location: { type: inThin ? "edge" : "grid" },
          setActive: vi.fn(),
          close: () => panels.splice(panels.indexOf(panel), 1),
        },
        group: { api: { isCollapsed: () => true, expand } },
      };
      panels.push(panel);
      return panel;
    }),
    // A wide layout: the folded side group fits, so it is unfolded as it is.
    width: 1165,
    toJSON: () => ({ edgeGroups: { right: { size: 360 } } }),
    getEdgeGroup: () => (thin ? { id: "thin-side", width: 35, isCollapsed: () => true, setSize: vi.fn() } : undefined),
  };
  return api;
};

describe("panelCommands", () => {
  beforeEach(() => {
    useDockStore.setState({ api: null, panels: [], openPanelIds: [], visiblePanelIds: [], pending: [] });
    usePhoneSheetStore.setState({ mounted: false, shown: false, tabs: [], active: null });
    // These cases open dev-only Panels; the guard has its own cases below.
    useDevModeStore.setState({ devMode: true });
  });

  describe("a dev-only Panel with Developer tools off (final review F5)", () => {
    beforeEach(() => useDevModeStore.setState({ devMode: false }));

    it.each(["graph-changes", "seed"] as const)("docked: refuses %s, and queues nothing", (id) => {
      openPanel(id);
      expect(useDockStore.getState().pending).toEqual([]);
    });

    it.each(["graph-changes", "seed"] as const)("phone: refuses %s, and the sheet stays down", (id) => {
      usePhoneSheetStore.getState().setMounted(true);
      openPanel(id);
      expect(usePhoneSheetStore.getState()).toMatchObject({ tabs: [], shown: false });
    });

    it("opens everyone's Panels as before, Scene Queries among them (ticket 072)", () => {
      openPanel("physics");
      openPanel("hierarchy-explorer");
      expect(useDockStore.getState().pending).toEqual(["physics", "hierarchy-explorer"]);
    });
  });

  it("docked: waits for the layout, then adds the Panel beside the Scene on its side", () => {
    openPanel("hierarchy-explorer");
    expect(useDockStore.getState().pending).toEqual(["hierarchy-explorer"]);

    const api = fakeApi();
    useDockStore.setState({
      api: api as never,
      panels: [{ id: "hierarchy-explorer", label: "Scene Queries", side: "left", Component: () => null }],
    });
    openPanel("hierarchy-explorer");
    expect(api.addPanel).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "hierarchy-explorer",
        component: "hierarchy-explorer",
        title: "Scene Queries",
        position: { referencePanel: "scene", direction: "left" },
      }),
    );
    expect(isPanelVisibleNow("hierarchy-explorer")).toBe(true);
    togglePanel("hierarchy-explorer");
    expect(api.getPanel("hierarchy-explorer")).toBeUndefined();
  });

  it("docked: opens the Timeline below the Scene, at its height (scene-ux R10)", () => {
    const api = fakeApi();
    useDockStore.setState({
      api: api as never,
      panels: [{ id: "timeline", label: "Timeline", side: "below", Component: () => null }],
    });
    openPanel("timeline");
    const options = api.addPanel.mock.calls[0]![0] as Record<string, unknown>;
    // 196 px: under the tab bar and the header, a row of tiles stays whole under a classic scrollbar.
    expect(options).toMatchObject({ id: "timeline", position: { referencePanel: "scene", direction: "below" }, initialHeight: 196 });
    expect(options).not.toHaveProperty("initialWidth");
  });

  it("docked: opens a side Panel at its width, never a height", () => {
    const api = fakeApi();
    useDockStore.setState({
      api: api as never,
      panels: [{ id: "hierarchy-explorer", label: "Scene Queries", side: "left", Component: () => null }],
    });
    openPanel("hierarchy-explorer");
    const options = api.addPanel.mock.calls[0]![0] as Record<string, unknown>;
    expect(options).toMatchObject({ initialWidth: 340 });
    expect(options).not.toHaveProperty("initialHeight");
  });

  it("docked, in Thin: adds the Panel to the side group and unfolds it", () => {
    const api = fakeApi({ thin: true });
    useDockStore.setState({
      api: api as never,
      panels: [{ id: "physics", label: "Physics", side: "right", Component: () => null }],
    });
    openPanel("physics");
    expect(api.addPanel).toHaveBeenCalledWith(
      expect.objectContaining({ id: "physics", position: { referenceGroup: "thin-side" } }),
    );
    expect(api.expand).toHaveBeenCalledTimes(1);
  });

  it("docked, in Thin: opening a Panel already in the side group unfolds it and brings it forward", () => {
    const api = fakeApi({ thin: true });
    useDockStore.setState({
      api: api as never,
      panels: [{ id: "physics", label: "Physics", side: "right", Component: () => null }],
    });
    openPanel("physics");
    api.expand.mockClear();
    openPanel("physics");
    expect(api.expand).toHaveBeenCalledTimes(1);
    expect(api.panels[0]?.api.setActive).toHaveBeenCalled();
  });

  it("docked: a Panel in the grid is never unfolded", () => {
    const api = fakeApi();
    useDockStore.setState({
      api: api as never,
      panels: [{ id: "physics", label: "Physics", side: "right", Component: () => null }],
    });
    openPanel("physics");
    openPanel("physics");
    expect(api.expand).not.toHaveBeenCalled();
  });

  it("phone: while the sheet is mounted, opens and closes go to its tabs, before the dock", () => {
    const api = fakeApi();
    useDockStore.setState({
      api: api as never,
      panels: [{ id: "physics", label: "Physics", side: "right", Component: () => null }],
    });
    usePhoneSheetStore.getState().setMounted(true);
    openPanel("physics");
    expect(usePhoneSheetStore.getState()).toMatchObject({ tabs: ["physics"], active: "physics", shown: true });
    expect(api.addPanel).not.toHaveBeenCalled();
    expect(isPanelOpenNow("physics")).toBe(true);
    expect(isPanelVisibleNow("physics")).toBe(true);

    openPanel("graph-changes");
    // Open behind the active tab: open, not visible.
    expect(isPanelOpenNow("physics")).toBe(true);
    expect(isPanelVisibleNow("physics")).toBe(false);

    usePhoneSheetStore.getState().hide();
    expect(isPanelOpenNow("graph-changes")).toBe(true);
    expect(isPanelVisibleNow("graph-changes")).toBe(false);

    closePanelById("physics");
    expect(usePhoneSheetStore.getState().tabs).toEqual(["graph-changes"]);
    expect(isPanelOpenNow("physics")).toBe(false);
  });

  it("phone: togglePanel closes the visible tab and opens a hidden one", () => {
    usePhoneSheetStore.getState().setMounted(true);
    togglePanel("hierarchy-explorer");
    expect(usePhoneSheetStore.getState()).toMatchObject({ tabs: ["hierarchy-explorer"], shown: true });
    togglePanel("hierarchy-explorer");
    expect(usePhoneSheetStore.getState().tabs).toEqual([]);
  });

  it("lowerPanels lowers a phone sheet that is up, keeping its tabs, and touches no docked Panel (F3)", () => {
    const api = fakeApi();
    useDockStore.setState({
      api: api as never,
      panels: [{ id: "physics", label: "Physics", side: "right", Component: () => null }],
    });
    openPanel("physics");
    lowerPanels();
    expect(isPanelSheetUp()).toBe(false);
    expect(api.getPanel("physics")).toBeDefined();

    usePhoneSheetStore.getState().setMounted(true);
    openPanel("physics");
    expect(isPanelSheetUp()).toBe(true);
    lowerPanels();
    expect(usePhoneSheetStore.getState()).toMatchObject({ shown: false, tabs: ["physics"], active: "physics" });
    expect(isPanelSheetUp()).toBe(false);
  });

  it("phone: an unmounted sheet takes nothing, the dock route stands", () => {
    usePhoneSheetStore.setState({ tabs: ["physics"], active: "physics", shown: true });
    openPanel("graph-changes");
    expect(useDockStore.getState().pending).toEqual(["graph-changes"]);
    expect(isPanelOpenNow("physics")).toBe(false);
  });
});

describe("backToGraph: a Panel that covers a narrow pane folds away", () => {
  const dock = (width: number, collapsed: boolean) => {
    vi.spyOn(host, "getHost").mockReturnValue({ ...host.getHost(), preferredLayout: "thin" });
    const collapse = vi.fn();
    useDockStore.setState({ api: { width, getEdgeGroup: () => ({ id: "thin-side", width: 280, isCollapsed: () => collapsed, collapse }) } as never });
    return collapse;
  };
  afterEach(() => vi.restoreAllMocks());

  it("only while one is open, and only where it covers the graph", () => {
    const narrow = dock(0, false);
    expect(backToGraph()).toBe(true);
    expect(narrow).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
    expect((dock(35, true), backToGraph())).toBe(false);
    vi.restoreAllMocks();
    expect((dock(1000, false), backToGraph())).toBe(false);
  });
});
