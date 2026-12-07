// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { DockviewApi } from "dockview-react";
import { StrictMode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dockApiForTests, DockedSceneLayout } from "./DockedSceneLayout";
import { useDockStore } from "./dockStore";
import { useLayoutStore } from "./layoutStore";
import { openPanel } from "./panelCommands";
import { usePhoneSheetStore } from "./phone/phoneSheetStore";
import { resetSceneProbe, sceneProbe } from "./sceneProbe";

import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { PHONE_QUERY } from "@/shared/hooks/useIsPhone";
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

describe("DockedSceneLayout: on a phone (spec §10)", () => {
  /** A phone query the test can cross, as a window resize across 640 px does. */
  const media = { matches: false, listeners: new Set<() => void>() };
  const setPhone = (phone: boolean) =>
    act(() => {
      media.matches = phone;
      for (const listener of [...media.listeners]) listener();
    });

  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    media.matches = false;
    media.listeners.clear();
    vi.stubGlobal("matchMedia", (query: string) => ({
      get matches() {
        return query === PHONE_QUERY && media.matches;
      },
      media: query,
      addEventListener: (_: string, listener: () => void) =>
        media.listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) =>
        media.listeners.delete(listener),
    }));
    resetSceneProbe();
    useDockStore.setState({ api: null, pending: [] });
    usePhoneSheetStore.setState({
      mounted: false,
      shown: false,
      tabs: [],
      active: null,
    });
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
    vi.unstubAllGlobals();
    usePhoneSheetStore.setState({
      mounted: false,
      shown: false,
      tabs: [],
      active: null,
    });
  });

  const sceneHostIn = (selector: string) =>
    document.querySelector(`${selector} [data-scene-host]`) !== null;

  it("mounts no dockview: the Scene fills the screen and the drawer's Panels open in the sheet", () => {
    media.matches = true;
    render(<DockedSceneLayout sourceId="" />, { wrapper: MemoryRouter });
    expect(dockApiForTests()).toBeNull();
    expect(document.querySelector(".dv-dockview")).toBeNull();
    expect(sceneHostIn("[data-phone-scene]")).toBe(true);
    expect(usePhoneSheetStore.getState().mounted).toBe(true);

    act(() => useDatasetsDrawerStore.getState().revealDatasets(["a"]));
    expect(usePhoneSheetStore.getState()).toMatchObject({
      tabs: ["datasets"],
      active: "datasets",
      shown: true,
    });
    expect(
      document.querySelector(
        '[role="dialog"][aria-label="Panels"] [data-semantra-panel="datasets"]',
      ),
    ).not.toBeNull();
    expect(sceneProbe().mounts).toBe(1);
  });

  // Ticket 072: Scene Queries opens by default in the docked Layouts only; the phone's sheet stays down.
  it("opens no Panel on load, Scene Queries included: the sheet stays down with no tabs", () => {
    media.matches = true;
    render(<DockedSceneLayout sourceId="" />, { wrapper: MemoryRouter });
    expect(usePhoneSheetStore.getState()).toMatchObject({
      shown: false,
      tabs: [],
      active: null,
    });
    expect(
      document.querySelector('[data-semantra-panel="hierarchy-explorer"]'),
    ).toBeNull();
  });

  it("is never the phone layout inside a host, however narrow the window", () => {
    const undoHost = setHost({ ...browserHost, kind: "obsidian" });
    try {
      media.matches = true;
      render(<DockedSceneLayout sourceId="" />, { wrapper: MemoryRouter });
      expect(document.querySelector("[data-phone-scene]")).toBeNull();
      expect(usePhoneSheetStore.getState().mounted).toBe(false);
    } finally {
      undoHost();
    }
  });

  // F4: the sheet came back up, unasked, after a desktop round trip, with a drawer tab gone stale.
  it("comes back from a desktop round trip lowered, with its tabs and no stale drawer tab", () => {
    media.matches = true;
    render(<DockedSceneLayout sourceId="" />, { wrapper: MemoryRouter });
    act(() => useDatasetsDrawerStore.getState().revealDatasets(["a"]));
    act(() => openPanel("physics"));
    expect(usePhoneSheetStore.getState()).toMatchObject({
      tabs: ["datasets", "physics"],
      shown: true,
    });

    setPhone(false);
    readyDock();
    // On the desktop the Datasets Panel is not open, so the drawer store has closed.
    expect(useDatasetsDrawerStore.getState().open).toBe(false);

    setPhone(true);
    expect(usePhoneSheetStore.getState()).toMatchObject({
      mounted: true,
      shown: false,
      tabs: ["physics"],
    });
    expect(
      document.querySelector('[role="dialog"][aria-label="Panels"]'),
    ).toBeNull();
  });

  it("shows, under StrictMode, a Panel asked for before the sheet was there", () => {
    media.matches = true;
    openPanel("physics");
    render(
      <StrictMode>
        <DockedSceneLayout sourceId="" />
      </StrictMode>,
      { wrapper: MemoryRouter },
    );
    expect(usePhoneSheetStore.getState()).toMatchObject({
      mounted: true,
      shown: true,
      tabs: ["physics"],
      active: "physics",
    });
  });

  it("crosses the phone query both ways under StrictMode with the Scene mounted once, booting dockview afresh", async () => {
    // Graph Changes is a dev-only Panel: it opens only with Developer tools on (F5).
    useDevModeStore.setState({ devMode: true });
    vi.useFakeTimers();
    render(
      <StrictMode>
        <DockedSceneLayout sourceId="" />
      </StrictMode>,
      { wrapper: MemoryRouter },
    );
    const desktop = readyDock();
    expect(useDockStore.getState().api).toBe(desktop);
    act(() => openPanel("graph-changes"));
    expect(desktop.getPanel("graph-changes")).toBeDefined();
    const sceneHost = document.querySelector("[data-scene-host]");
    await act(async () => {
      await Promise.resolve();
    });

    setPhone(true);
    // The save still waiting on its debounce was made on the way out (F9).
    expect(JSON.stringify(useLayoutStore.getState().kept.explore)).toContain(
      "graph-changes",
    );
    expect(sceneProbe()).toMatchObject({ mounts: 1, unmounts: 0 });
    expect(document.querySelector("[data-scene-host]")).toBe(sceneHost);
    expect(sceneHostIn("[data-phone-scene]")).toBe(true);
    // The old api is watched no more, and gone from the store: the seam routes to the sheet.
    expect(useDockStore.getState()).toMatchObject({
      api: null,
      openPanelIds: [],
    });
    expect(usePhoneSheetStore.getState().mounted).toBe(true);
    act(() => openPanel("physics"));
    expect(usePhoneSheetStore.getState()).toMatchObject({
      tabs: ["physics"],
      shown: true,
    });
    expect(desktop.getPanel("physics")).toBeUndefined();
    const kept = useLayoutStore.getState().kept;
    await settleAutosave();
    expect(useLayoutStore.getState().kept).toBe(kept);

    setPhone(false);
    const again = readyDock();
    expect(again).not.toBe(desktop);
    expect(useDockStore.getState().api).toBe(again);
    expect(usePhoneSheetStore.getState().mounted).toBe(false);
    expect(again.getPanel("scene")).toBeDefined();
    expect(sceneHostIn("[data-scene-slot]")).toBe(true);
    expect(document.querySelector("[data-phone-scene]")).toBeNull();
    expect(sceneProbe()).toMatchObject({ mounts: 1, unmounts: 0 });

    // The fresh api is watched (the seam docks again) and autosaved.
    act(() => openPanel("graph-changes"));
    expect(again.getPanel("graph-changes")).toBeDefined();
    expect(useDockStore.getState().openPanelIds).toContain("graph-changes");
    act(() =>
      again.addFloatingGroup(panelOf(again, "graph-changes"), {
        width: 300,
        height: 300,
      }),
    );
    await settleAutosave();
    expect(JSON.stringify(useLayoutStore.getState().kept.explore)).toContain(
      "graph-changes",
    );
  });
});
