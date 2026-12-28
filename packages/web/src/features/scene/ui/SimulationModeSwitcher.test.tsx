// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SimulationModeSwitcher } from "./SimulationModeSwitcher";

import { setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useAmbientStore } from "@/features/scene/camera/ambient/ambientStore";
import { useDockStore } from "@/features/scene/dock/dockStore";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { usePresetTuningStore } from "@/features/scene/graph/simulation/state/presetTuningStore";
import { useSceneChromeStore } from "@/features/shell/zones/sceneChromeStore";
import { FULL_FIT, SceneFitProvider, fitForWidth } from "@/features/shell/zones/sceneFit";
import { useDevModeStore } from "@/shared/config/devMode";
import { useSimulationConfigStore } from "@/shared/store";

// A preset switch reframes through the shared framing slot; counted, never run.
const claimFrameRequest = vi.hoisted(() => vi.fn());
vi.mock("@/features/scene/camera/resultFraming", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/scene/camera/resultFraming")>()),
  claimFrameRequest,
}));

const initialSimulation = useSimulationStore.getState();
const initialDock = useDockStore.getState();
const initialAmbient = useAmbientStore.getState();
const initialSimulationConfig = useSimulationConfigStore.getState();

describe("SimulationModeSwitcher, the layout corner control", () => {
  afterEach(() => {
    cleanup();
    useSimulationStore.setState(initialSimulation, true);
    useDockStore.setState(initialDock, true);
    useSimulationConfigStore.setState(initialSimulationConfig, true);
    useAmbientStore.setState(initialAmbient, true);
    useDevModeStore.setState({ devMode: false });
    useSceneChromeStore.setState({ filtersOpen: false });
  });

  it("is placed by its layout zone, with no position of its own (#83)", () => {
    const { container } = render(<SimulationModeSwitcher />);
    expect((container.firstElementChild as HTMLElement).className).not.toMatch(/\b(absolute|fixed)\b/);
  });

  // The corner rule (spec R1): the bottom row never stacks, so the pill never wraps. A narrow Scene gets
  // the compact forms instead (below).
  it("never wraps, in a narrow Scene or a wide one", () => {
    const pill = () => screen.getByRole("radiogroup", { name: "Simulation mode" }).parentElement!;
    for (const fit of [fitForWidth(13), FULL_FIT]) {
      const { unmount } = render(
        <SceneFitProvider value={fit}>
          <SimulationModeSwitcher />
        </SceneFitProvider>,
      );
      expect(pill().className).not.toContain("flex-wrap");
      unmount();
    }
  });

  const presetLabels = () =>
    within(screen.getByRole("radiogroup", { name: "Simulation mode" }))
      .queryAllByRole("radio")
      .map((radio) => radio.getAttribute("aria-label"));

  const MORE = { name: "More layouts" };
  const menuItems = () => within(screen.getByRole("menu", { name: "Layout presets" })).getAllByRole("menuitemradio");
  /** Opens the More layouts menu and picks a mode from it. */
  const pick = (name: string) => {
    fireEvent.click(screen.getByRole("button", MORE));
    fireEvent.click(within(screen.getByRole("menu", { name: "Layout presets" })).getByRole("menuitemradio", { name }));
  };

  // Ticket quiet-scene/140: the corner is pause, the current mode and a menu at every width, a 1440 px
  // window's Scene (about 88 rem) included.
  it("shows pause and the current mode alone at 1440 px, and every mode opens from its menu", () => {
    useSimulationStore.setState({ enabled: true, simulationLayout: null });
    render(
      <SceneFitProvider value={fitForWidth(88)}>
        <SimulationModeSwitcher />
      </SceneFitProvider>,
    );
    expect(screen.getByRole("button", { name: "Pause simulation" })).toBeTruthy();
    expect(presetLabels()).toEqual(["Force"]);
    fireEvent.click(screen.getByRole("button", MORE));
    expect(menuItems().map((item) => item.textContent)).toEqual(["Cluster", "Radial", "Force", "Tree", "Real places"]);
  });

  it("opens each mode from the menu and makes it the current one", () => {
    // Cluster's menu holds the Cohesion slider, a Radix slider, which measures itself.
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    render(<SimulationModeSwitcher />);
    for (const [name, id] of [["Cluster", "cluster"], ["Radial", "radial"], ["Tree", "tree"], ["Real places", "placed"], ["Force", "force"]] as const) {
      pick(name);
      expect(useSimulationStore.getState().activePresetId).toBe(id);
      expect(presetLabels()).toEqual([name]);
    }
    vi.unstubAllGlobals();
  });

  it("shows the Draft sandbox in the menu only in dev mode (#110)", () => {
    const { unmount } = render(<SimulationModeSwitcher />);
    fireEvent.click(screen.getByRole("button", MORE));
    expect(screen.queryByRole("menuitemradio", { name: "Draft" })).toBeNull();
    unmount();

    useDevModeStore.setState({ devMode: true });
    render(<SimulationModeSwitcher />);
    fireEvent.click(screen.getByRole("button", MORE));
    expect(menuItems().map((item) => item.textContent)).toEqual(["Cluster", "Radial", "Force", "Tree", "Real places", "Draft"]);
  });

  it("still shows Draft while it is the active layout, so the switcher never shows nothing selected", () => {
    useSimulationStore.getState().applyPreset("draft");
    render(<SimulationModeSwitcher />);
    expect(screen.getByRole("radio", { name: "Draft" }).getAttribute("aria-checked")).toBe("true");
  });

  it("offers Tree, with a folder-tree icon, which lays the graph out as a tree", () => {
    render(<SimulationModeSwitcher />);
    pick("Tree");
    expect(screen.getByRole("radio", { name: "Tree" }).querySelector("svg.lucide-folder-tree")).not.toBeNull();
    expect(useSimulationStore.getState().activePresetId).toBe("tree");
    expect(useSimulationStore.getState().layoutMode).toBe("tree");
  });

  it("applies a clicked preset once, and reframes once (#185)", async () => {
    claimFrameRequest.mockClear();
    const applyPreset = vi.fn(initialSimulation.applyPreset);
    useSimulationStore.setState({ applyPreset, nodeLookup: new Map([["a", { id: "a" } as never]]) });
    render(<SimulationModeSwitcher />);

    pick("Radial");

    expect(applyPreset.mock.calls).toEqual([["radial"]]);
    expect(useSimulationStore.getState().activePresetId).toBe("radial");
    await vi.waitFor(() => expect(claimFrameRequest).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(claimFrameRequest).toHaveBeenCalledTimes(1);
  });

  it("offers the group cohesion knob in the menu only while a layout pulls by Groups (#116), never in the pill", () => {
    // The knob is a Radix slider, which measures itself; jsdom has no ResizeObserver.
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const knob = () => screen.queryByRole("slider", { name: "Group cohesion" });
    try {
      // Plain Force pulls by nothing.
      useSimulationStore.getState().applyPreset("force");
      const { unmount } = render(<SimulationModeSwitcher />);
      fireEvent.click(screen.getByRole("button", MORE));
      expect(knob()).toBeNull();
      unmount();

      // Force with a Grouping arranging pulls toward its Groups.
      setLiveGrouping({ keys: [{ kind: "folder" }] });
      const force = render(<SimulationModeSwitcher />);
      expect(knob()).toBeNull();
      fireEvent.click(screen.getByRole("button", MORE));
      expect(knob()).not.toBeNull();
      force.unmount();
      useNamedQueryStore.getState().clear();

      // Cluster always does; the knob writes the setting.
      useSimulationStore.getState().applyPreset("cluster");
      render(<SimulationModeSwitcher />);
      fireEvent.click(screen.getByRole("button", MORE));
      const slider = screen.getByRole("slider", { name: "Group cohesion" });
      expect(Number(slider.getAttribute("aria-valuenow"))).toBe(0.5);
      fireEvent.keyDown(slider, { key: "ArrowRight" });
      expect(useSimulationConfigStore.getState().groupCohesion01).toBeGreaterThan(0.5);
    } finally {
      useNamedQueryStore.getState().clear();
      vi.unstubAllGlobals();
    }
  });

  // Physics is everyone's Panel (spec R28, final review F6): the row is there with Developer tools off.
  it("keeps right-click → Open Physics Panel, with Developer tools off", () => {
    render(<SimulationModeSwitcher />);
    fireEvent.contextMenu(screen.getByRole("radiogroup", { name: "Simulation mode" }));
    fireEvent.click(screen.getByText("Open Physics Panel"));
    // Before the dock is ready an open waits in `pending`.
    expect(useDockStore.getState().pending).toContain("physics");
  });

  // F2: a Physics Panel open behind another tab is not on screen: the menu brings it forward.
  it("offers to open a Physics Panel that is open but not on screen, and brings it to the front", () => {
    const setActive = vi.fn();
    const close = vi.fn();
    const physics = {
      api: { isVisible: false, location: { type: "grid" }, setActive, close },
      group: { api: { isCollapsed: () => false } },
    };
    useDockStore.setState({
      api: { getPanel: (id: string) => (id === "physics" ? physics : undefined) } as never,
      openPanelIds: ["physics"],
      visiblePanelIds: [],
    });
    render(<SimulationModeSwitcher />);
    fireEvent.contextMenu(screen.getByRole("radiogroup", { name: "Simulation mode" }));
    fireEvent.click(screen.getByText("Open Physics Panel"));
    expect(setActive).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
  });

  describe("the More layouts menu (scene-ux R6, ticket quiet-scene/140)", () => {
    beforeEach(() => {
      vi.stubGlobal(
        "ResizeObserver",
        class {
          observe() {}
          unobserve() {}
          disconnect() {}
        },
      );
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      useNamedQueryStore.getState().clear();
    });

    const compact = () => render(<SimulationModeSwitcher />);

    it("shows pause, the active preset alone, and a More layouts button", () => {
      useSimulationStore.getState().applyPreset("force");
      compact();
      expect(screen.getByRole("button", { name: "Pause simulation" })).toBeTruthy();
      expect(presetLabels()).toEqual(["Force"]);
      expect(screen.getByRole("button", { name: "More layouts" })).toBeTruthy();
    });

    it("lists every preset in the menu, the active one checked, and applies a pick", () => {
      useSimulationStore.getState().applyPreset("force");
      compact();
      fireEvent.click(screen.getByRole("button", { name: "More layouts" }));
      const menu = screen.getByRole("menu", { name: "Layout presets" });
      const items = within(menu).getAllByRole("menuitemradio");
      expect(items.map((item) => item.textContent)).toEqual(["Cluster", "Radial", "Force", "Tree", "Real places"]);
      expect(within(menu).getByRole("menuitemradio", { name: "Force" }).getAttribute("aria-checked")).toBe("true");

      fireEvent.click(within(menu).getByRole("menuitemradio", { name: "Tree" }));
      expect(useSimulationStore.getState().activePresetId).toBe("tree");
      expect(screen.queryByRole("menu", { name: "Layout presets" })).toBeNull();
      expect(presetLabels()).toEqual(["Tree"]);
    });

    it("closes the menu on Escape", () => {
      compact();
      fireEvent.click(screen.getByRole("button", { name: "More layouts" }));
      fireEvent.keyDown(screen.getByRole("dialog", { name: "Layouts" }), { key: "Escape" });
      expect(screen.queryByRole("menu", { name: "Layout presets" })).toBeNull();
    });

    it("keeps the Draft sandbox out of the menu outside dev mode, unless it is active", () => {
      compact();
      fireEvent.click(screen.getByRole("button", { name: "More layouts" }));
      expect(screen.queryByRole("menuitemradio", { name: "Draft" })).toBeNull();
    });

    it("keeps right-click tuning on the active preset", () => {
      useSimulationStore.getState().applyPreset("force");
      compact();
      fireEvent.contextMenu(screen.getByRole("radio", { name: "Force" }));
      expect(screen.getByRole("dialog", { name: "Tune Force" })).toBeTruthy();
    });

    // scene-ux F5: on a touch the long press and the menu would both stand over the Scene.
    it("closes the More layouts menu when tuning opens, and tuning when the menu opens", () => {
      vi.useFakeTimers();
      useSimulationStore.getState().applyPreset("force");
      compact();
      fireEvent.click(screen.getByRole("button", { name: "More layouts" }));
      expect(screen.getByRole("dialog", { name: "Layouts" })).toBeTruthy();

      const force = screen.getByRole("radio", { name: "Force" });
      fireEvent.pointerDown(force, { pointerType: "touch" });
      act(() => {
        vi.advanceTimersByTime(600);
      });
      expect(screen.getByRole("dialog", { name: "Tune Force" })).toBeTruthy();
      expect(screen.queryByRole("dialog", { name: "Layouts" })).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "More layouts" }));
      expect(screen.getByRole("dialog", { name: "Layouts" })).toBeTruthy();
      expect(screen.queryByRole("dialog", { name: "Tune Force" })).toBeNull();
      vi.useRealTimers();
    });

    it("holds the cohesion slider in the menu, not in the pill", () => {
      useSimulationStore.getState().applyPreset("cluster");
      compact();
      expect(screen.queryByRole("slider", { name: "Group cohesion" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "More layouts" }));
      const menu = screen.getByRole("menu", { name: "Layout presets" });
      expect(menu.closest("[role=dialog]")?.querySelector("[role=slider][aria-label='Group cohesion']")).not.toBeNull();
    });
  });

  // Spec R14: tiny below cornerPreset only (the query bar's rules that made it tiny beside the bar went
  // with the bar, ticket 073). The Cohesion slider is in the More layouts menu at every width.
  describe("the tiny form (spec R14)", () => {
    beforeEach(() => {
      vi.stubGlobal(
        "ResizeObserver",
        class {
          observe() {}
          unobserve() {}
          disconnect() {}
        },
      );
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      useNamedQueryStore.getState().clear();
    });

    const at = (rem: number) =>
      render(
        <SceneFitProvider value={fitForWidth(rem)}>
          <SimulationModeSwitcher />
        </SceneFitProvider>,
      );

    it("below cornerPreset (20 rem) shows pause and More layouts only, the preset picked in the menu", () => {
      useSimulationStore.getState().applyPreset("force");
      at(19);
      expect(screen.getByRole("button", { name: "Pause simulation" })).toBeTruthy();
      expect(presetLabels()).toEqual([]);
      fireEvent.click(screen.getByRole("button", MORE));
      const menu = screen.getByRole("menu", { name: "Layout presets" });
      expect(within(menu).getByRole("menuitemradio", { name: "Force" }).getAttribute("aria-checked")).toBe("true");
      fireEvent.click(within(menu).getByRole("menuitemradio", { name: "Tree" }));
      expect(useSimulationStore.getState().activePresetId).toBe("tree");
    });

    it("keeps the active preset's button from 20 rem, at any wider Scene", () => {
      for (const rem of [20, 25, 40, 100]) {
        useSimulationStore.getState().applyPreset("force");
        const { unmount } = at(rem);
        expect(presetLabels(), `at ${rem} rem`).toEqual(["Force"]);
        expect(screen.getByRole("button", MORE), `at ${rem} rem`).toBeTruthy();
        unmount();
      }
    });

    it("keeps the Cohesion slider in the menu at every width, never in the pill", () => {
      for (const rem of [19, 25, 44.5, 100]) {
        useSimulationStore.getState().applyPreset("cluster");
        const { unmount } = at(rem);
        expect(screen.queryByRole("slider", { name: "Group cohesion" }), `at ${rem} rem`).toBeNull();
        expect(screen.queryByRole("button", { name: "Cohesion" })).toBeNull();
        fireEvent.click(screen.getByRole("button", MORE));
        expect(screen.getByRole("slider", { name: "Group cohesion" }), `at ${rem} rem`).toBeTruthy();
        unmount();
      }
    });
  });

  describe("tuning a preset from the strip (spec §9, R14)", () => {
    beforeEach(() => {
      vi.stubGlobal(
        "ResizeObserver",
        class {
          observe() {}
          unobserve() {}
          disconnect() {}
        },
      );
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      vi.useRealTimers();
      usePresetTuningStore.setState({ strengths: {} });
    });

    // Tuning acts on the current mode, the one button the corner draws; another mode is picked in the menu first.
    const renderWith = (presetId: string) => {
      useSimulationStore.getState().applyPreset(presetId);
      return render(<SimulationModeSwitcher />);
    };

    it("still opens the raw force popover on a left click of the active preset in dev mode", () => {
      useDevModeStore.setState({ devMode: true });
      render(<SimulationModeSwitcher />);
      fireEvent.click(screen.getByRole("radio", { name: "Force" }));
      expect(screen.getByPlaceholderText("Preset Name (Press Enter to save)")).toBeTruthy();
      expect(screen.queryByRole("dialog", { name: "Tune Force" })).toBeNull();
    });

    it("opens the current mode's tuning popover on right-click", () => {
      renderWith("tree");
      fireEvent.contextMenu(screen.getByRole("radio", { name: "Tree" }));

      expect(useSimulationStore.getState().activePresetId).toBe("tree");
      expect(screen.getByRole("dialog", { name: "Tune Tree" })).toBeTruthy();
      expect(screen.getByRole("slider", { name: "Hold the tree" })).toBeTruthy();
    });

    it("opens the tuning popover, not the pill's menu, even in dev mode", () => {
      useDevModeStore.setState({ devMode: true });
      renderWith("tree");
      fireEvent.contextMenu(screen.getByRole("radio", { name: "Tree" }));

      expect(screen.getByRole("dialog", { name: "Tune Tree" })).toBeTruthy();
      expect(screen.queryByRole("menu")).toBeNull();
    });

    it("opens it from the context-menu key as well", () => {
      renderWith("radial");
      fireEvent.keyDown(screen.getByRole("radio", { name: "Radial" }), { key: "ContextMenu" });
      expect(screen.getByRole("dialog", { name: "Tune Radial" })).toBeTruthy();
    });

    it("opens it on a long press of a touch, and the press-up does not undo it", () => {
      vi.useFakeTimers();
      renderWith("cluster");
      const cluster = screen.getByRole("radio", { name: "Cluster" });
      fireEvent.pointerDown(cluster, { pointerType: "touch" });
      act(() => {
        vi.advanceTimersByTime(600);
      });
      expect(screen.getByRole("dialog", { name: "Tune Cluster" })).toBeTruthy();
      expect(useSimulationStore.getState().activePresetId).toBe("cluster");
    });

    it("closes on Escape and leaves the selection alone", () => {
      renderWith("tree");
      fireEvent.contextMenu(screen.getByRole("radio", { name: "Tree" }));
      fireEvent.keyDown(screen.getByRole("dialog", { name: "Tune Tree" }), { key: "Escape" });

      expect(screen.queryByRole("dialog", { name: "Tune Tree" })).toBeNull();
      expect(useSimulationStore.getState().activePresetId).toBe("tree");
    });

    it("closes when another mode is picked from the menu", () => {
      renderWith("tree");
      fireEvent.contextMenu(screen.getByRole("radio", { name: "Tree" }));
      expect(screen.getByRole("dialog", { name: "Tune Tree" })).toBeTruthy();

      pick("Force");

      expect(useSimulationStore.getState().activePresetId).toBe("force");
      expect(screen.queryByRole("dialog", { name: "Tune Tree" })).toBeNull();
    });

    it("keeps a raised strength across a switch away and back", () => {
      renderWith("tree");
      fireEvent.contextMenu(screen.getByRole("radio", { name: "Tree" }));
      fireEvent.keyDown(screen.getByRole("slider", { name: "Hold the tree" }), { key: "ArrowRight" });
      const raised = (useSimulationConfigStore.getState().forceSpecs.find((spec) => spec.id === "x")?.params as { strength: number })
        .strength;
      expect(raised).toBeGreaterThan(0.3);

      pick("Force");
      pick("Tree");

      const x = useSimulationConfigStore.getState().forceSpecs.find((spec) => spec.id === "x")?.params as { strength: number };
      expect(x.strength).toBe(raised);
    });
  });

  // quiet-scene/166: Motion moved here from the View menu.
  describe("the Motion button", () => {
    // The pace slider (Radix) measures itself; jsdom has no ResizeObserver.
    beforeEach(() => {
      vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    });
    afterEach(() => vi.unstubAllGlobals());

    const openMotion = () => {
      fireEvent.click(screen.getByRole("button", { name: "Motion" }));
      return screen.getByRole("region", { name: "Motion" });
    };

    it("sits right after play/pause and opens the five rows, and starting Orbit or Wander closes it", () => {
      render(<SimulationModeSwitcher />);
      const motion = openMotion();
      expect(within(motion).getByRole("radiogroup", { name: "Orbit speed" })).toBeTruthy();
      expect(within(motion).getByRole("radiogroup", { name: "Wander path" })).toBeTruthy();
      expect(within(motion).getByRole("slider", { name: "Wander pace" })).toBeTruthy();
      fireEvent.click(within(motion).getByRole("radio", { name: "Lively" }));
      expect(useAmbientStore.getState().orbitSpeed).toBe("lively");
      fireEvent.click(within(motion).getByRole("radio", { name: "Random" }));
      expect(useAmbientStore.getState().wanderStyle).toBe("random");

      fireEvent.click(within(motion).getByRole("switch", { name: "Orbit" }));
      expect(useAmbientStore.getState().mode).toBe("orbit");
      expect(screen.queryByRole("region", { name: "Motion" })).toBeNull();
      expect(screen.getByRole("button", { name: "Motion" }).getAttribute("aria-pressed")).toBe("true");

      fireEvent.click(within(openMotion()).getByRole("switch", { name: "Wander" }));
      expect(useAmbientStore.getState().mode).toBe("wander");
      fireEvent.click(within(openMotion()).getByRole("switch", { name: "Wander" }));
      expect(useAmbientStore.getState().mode).toBe("off");
    });

    it("marks the popover, not the button, as an ambient control so a row does not stop the motion", () => {
      render(<SimulationModeSwitcher />);
      const motion = openMotion();
      expect(motion.closest("[data-ambient-controls]")).not.toBeNull();
      expect(screen.getByRole("button", { name: "Motion" }).closest("[data-ambient-controls]")).toBeNull();
    });

    it("closes More layouts when it opens, and the other way round", () => {
      render(<SimulationModeSwitcher />);
      fireEvent.click(screen.getByRole("button", { name: "More layouts" }));
      expect(screen.getByRole("dialog", { name: "Layouts" })).toBeTruthy();
      openMotion();
      expect(screen.queryByRole("dialog", { name: "Layouts" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "More layouts" }));
      expect(screen.queryByRole("region", { name: "Motion" })).toBeNull();
    });

    it("offers no Orbit while the system asks for reduced motion", () => {
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: query.includes("prefers-reduced-motion"),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
      render(<SimulationModeSwitcher />);
      const motion = openMotion();
      expect((within(motion).getByRole("switch", { name: "Orbit" }) as HTMLButtonElement).disabled).toBe(true);
      expect(within(motion).getByRole("switch", { name: "Wander" })).toBeTruthy();
    });

    it("stays in the tiny form", () => {
      render(
        <SceneFitProvider value={fitForWidth(13)}>
          <SimulationModeSwitcher />
        </SceneFitProvider>,
      );
      expect(screen.getByRole("button", { name: "Motion" })).toBeTruthy();
    });
  });
});
