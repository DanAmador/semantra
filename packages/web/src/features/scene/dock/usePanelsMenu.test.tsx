// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useDockStore } from "./dockStore";
import { listPanels } from "./panelRegistry";
import { usePhoneSheetStore } from "./phone/phoneSheetStore";
import { usePanelsMenu } from "./usePanelsMenu";

import { useDevModeStore } from "@/shared/config/devMode";

/** Just enough of DockviewApi: panels that mirror into the dock store the way the real watcher does. */
const fakeApi = () => {
  const panels: { id: string; api: { isVisible: boolean; location: { type: string }; setActive: () => void; close: () => void } }[] = [];
  const sync = () => useDockStore.getState().syncFromApi();
  const api = {
    panels,
    getPanel: (id: string) => panels.find((panel) => panel.id === id),
    addPanel: (options: { id: string }) => {
      const panel = {
        id: options.id,
        api: {
          isVisible: true,
          location: { type: "grid" },
          setActive: () => {},
          close: () => {
            panels.splice(panels.indexOf(panel), 1);
            sync();
          },
        },
      };
      panels.push(panel);
      sync();
      return panel;
    },
    getEdgeGroup: () => undefined,
  };
  return api;
};

const ids = (hook: { current: ReturnType<typeof usePanelsMenu> }) => hook.current.panels.map((panel) => panel.id);

describe("usePanelsMenu", () => {
  beforeEach(() => {
    useDevModeStore.setState({ devMode: false });
    useDockStore.setState({ api: null, panels: [], openPanelIds: [], visiblePanelIds: [], pending: [] });
    usePhoneSheetStore.setState({ mounted: false, shown: false, tabs: [], active: null });
  });
  afterEach(() => {
    cleanup();
    useDevModeStore.setState({ devMode: false });
    useDockStore.setState({ api: null, panels: [], openPanelIds: [], visiblePanelIds: [], pending: [] });
    usePhoneSheetStore.setState({ mounted: false, shown: false, tabs: [], active: null });
  });

  it("offers the six Panels everyone sees, Scene Queries among them, and Developer tools adds Graph Changes and Seed (R28, ticket 072)", () => {
    const { result } = renderHook(() => usePanelsMenu());
    expect(ids(result)).toEqual(["node-details", "timeline", "datasets", "connector-library", "physics", "hierarchy-explorer"]);

    act(() => useDevModeStore.setState({ devMode: true }));
    expect(ids(result)).toEqual([
      "node-details",
      "timeline",
      "datasets",
      "connector-library",
      "physics",
      "hierarchy-explorer",
      "graph-changes",
      "seed",
    ]);
  });

  it("toggle opens a Panel and toggles it closed, isOpen following", () => {
    useDockStore.setState({ api: fakeApi() as never, panels: listPanels() });
    const { result } = renderHook(() => usePanelsMenu());
    expect(result.current.isOpen("physics")).toBe(false);

    act(() => result.current.toggle("physics"));
    expect(result.current.isOpen("physics")).toBe(true);

    act(() => result.current.toggle("physics"));
    expect(result.current.isOpen("physics")).toBe(false);
  });

  // F2: the check mark says open; the toggle closes only a Panel on screen, and brings an open one forward.
  it("toggle brings an open Panel that is not on screen to the front, and closes only a shown one", () => {
    const { result } = renderHook(() => usePanelsMenu());
    act(() => usePhoneSheetStore.setState({ mounted: true, shown: false, tabs: ["physics"], active: "physics" }));
    expect(result.current.isOpen("physics")).toBe(true);

    act(() => result.current.toggle("physics"));
    expect(usePhoneSheetStore.getState()).toMatchObject({ shown: true, tabs: ["physics"], active: "physics" });

    act(() => result.current.toggle("physics"));
    expect(usePhoneSheetStore.getState().tabs).toEqual([]);
  });

  it("phone: with the sheet mounted, toggle opens a tab then closes it, isOpen following", () => {
    useDockStore.setState({ api: fakeApi() as never, panels: listPanels() });
    const { result } = renderHook(() => usePanelsMenu());
    act(() => usePhoneSheetStore.getState().setMounted(true));

    act(() => result.current.toggle("physics"));
    expect(usePhoneSheetStore.getState().tabs).toEqual(["physics"]);
    expect(useDockStore.getState().openPanelIds).toEqual([]);
    expect(result.current.isOpen("physics")).toBe(true);

    // Hidden is still open: the tab stays.
    act(() => usePhoneSheetStore.getState().hide());
    expect(result.current.isOpen("physics")).toBe(true);

    // Not on screen: the toggle shows it again; shown, it closes the tab.
    act(() => result.current.toggle("physics"));
    expect(usePhoneSheetStore.getState().shown).toBe(true);
    act(() => result.current.toggle("physics"));
    expect(usePhoneSheetStore.getState().tabs).toEqual([]);
    expect(result.current.isOpen("physics")).toBe(false);
  });
});
