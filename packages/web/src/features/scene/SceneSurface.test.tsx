// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// SceneSurface is the scene chrome composition root (moved here from the floating shell's
// SceneCanvasLayout, deleted with it). This suite guards against
// fully-tested components being mounted by nothing; every heavy subtree is mocked to
// a stub, and the assertions are purely "is it wired".

vi.mock("./hooks/useSceneCommandPaletteShortcut", () => ({
  useSceneCommandPaletteShortcut: vi.fn(),
}));
vi.mock("./SceneRuntimeControllers", () => ({
  SceneRuntimeControllers: () => null,
}));
// Rendered as a real element (not null) so the mount-point test can prove the
// tour runner is NOT one of its descendants.
vi.mock("./ui/SceneEmptyState", () => ({
  SceneEmptyState: () => <div data-testid="scene-empty-state" />,
}));
// Set `canvasCrash.value` to make the 3D canvas throw, as a lost WebGL context would.
const canvasCrash = vi.hoisted(() => ({ value: false }));
vi.mock("@/features/scene/canvas/CanvasElements", () => ({
  CanvasElements: () => {
    if (canvasCrash.value) throw new Error("WebGL context lost");
    return null;
  },
}));
vi.mock("@/features/scene/canvas/Viewport", () => ({
  Viewport: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/features/scene/graph/simulation/state", () => ({
  useSimulationStore: {
    getState: () => ({ simulationPause: vi.fn(), simulationResume: vi.fn() }),
  },
}));
vi.mock("@/features/scene/panels/shared/PanelContextMenu", () => ({
  PanelContextMenu: ({ children }: { children?: React.ReactNode }) => children,
}));
vi.mock("@/entities/source/sceneDataSourceStore", () => ({
  useSceneDataSourceStore: (selector: (s: unknown) => unknown) =>
    selector({ attachedSources: new Map() }),
}));
vi.mock("@/features/scene/state/sceneSessionStore", () => ({
  useSceneSessionStore: (selector: (s: unknown) => unknown) =>
    selector({ sceneVisible: true }),
}));
// Every zone's chrome renders a marker, so the suite can check which zone it landed in.
vi.mock("@/features/scene/ui/ActiveJobsIndicator", () => ({
  ActiveJobsIndicator: () => <div data-testid="jobs" />,
}));
vi.mock("@/features/scene/ui/JobsPopup", () => ({
  JobsPopup: () => <div data-testid="job-popup" />,
}));
vi.mock("@/features/scene/ui/SimulationModeSwitcher", () => ({
  SimulationModeSwitcher: () => <div data-testid="simulation" />,
}));
vi.mock("@/features/shell/brand/WorkspaceStrip", () => ({
  WorkspaceStrip: () => <div data-testid="brand-card" />,
}));
vi.mock("@/features/shell/brand/SharedSceneNotice", () => ({
  SharedSceneNotice: () => <div data-testid="shared-scene-notice" />,
}));
const toolbarCrash = vi.hoisted(() => ({ value: false }));
vi.mock("@/features/shell/toolbar/SceneToolbar", () => ({
  SceneToolbar: () => {
    if (toolbarCrash.value) throw new Error("toolbar broke");
    return <div data-testid="toolbar" />;
  },
}));
vi.mock("@/features/shell/viewcube/ViewCubeSlot", () => ({
  ViewCubeSlot: () => <div data-testid="view-cube-slot" />,
}));
vi.mock("@/features/shell/inspector/PhoneSelectionChip", () => ({
  PhoneSelectionChip: () => <div data-testid="selection-chip" />,
}));
vi.mock("@/features/shell/inspector/SelectionChipSlot", () => ({
  SelectionChipSlot: () => <div data-testid="inspector" />,
}));
vi.mock("@/features/shell/hint/GestureHint", () => ({
  GestureHint: () => <div data-testid="gesture-hint" />,
}));
// Ticket 071: the centred pop-up has its own suites (CommandPalette.mount.test.tsx); here only its mount.
vi.mock("@/features/command-palette/CommandPalette", () => ({
  CommandPalette: ({ sourceId }: { sourceId: string }) => <div data-testid="command-palette-popup" data-source={sourceId} />,
}));
vi.mock("@/features/datasets/ui/SceneDatasetDropTarget", () => ({
  SceneDatasetDropTarget: () => null,
}));
// #59: the cheatsheet is its own tested subtree (ShortcutsCheatsheet.test.tsx);
// stubbed here like every other mounted-but-not-under-test child so this
// suite's `@/shared/ui` mock (Toaster only, below) doesn't need Dialog too.
vi.mock("@/features/interaction/ui/ShortcutsCheatsheet", () => ({
  ShortcutsCheatsheet: () => null,
}));
vi.mock("@/shared/config/devMode", () => ({
  DevModeEffects: () => null,
  DevModeHotkey: () => null,
  // The scene crash fallback reads dev mode to decide whether to show the stack.
  useDevModeStore: (selector: (s: { devMode: boolean }) => unknown) => selector({ devMode: false }),
}));
vi.mock("@/shared/ui", async (original) => ({ ...(await original<object>()), Toaster: () => null }));

const { useUpgradeStoredDemoTour } = vi.hoisted(() => ({ useUpgradeStoredDemoTour: vi.fn() }));
vi.mock("@/features/tour/useUpgradeStoredDemoTour", () => ({ useUpgradeStoredDemoTour }));
const tourRunnerCrash = vi.hoisted(() => ({ throws: false }));
vi.mock("@/features/tour/TourRunner", () => ({
  default: () => {
    if (tourRunnerCrash.throws) throw new Error("the tour runner crashed");
    return <div data-testid="tour-runner" />;
  },
}));

// The three chrome components under wiring-test: stubs.
vi.mock("@/features/scene/ui/PathModeBanner", () => ({
  PathModeBanner: () => <div data-testid="path-mode-banner" />,
}));
vi.mock("@/features/scene/navigation/WalkHint", () => ({
  WalkHint: () => <div data-testid="walk-hint" />,
}));
vi.mock("@/features/scene/ui/RunFeedbackChip", () => ({
  RunFeedbackChip: () => <div data-testid="run-feedback-chip" />,
}));
vi.mock("@/features/host-vault/ui/VaultShownLine", () => ({
  VaultShownLine: () => <div data-testid="vault-shown" />,
}));
vi.mock("@/features/scene/ui/KindLegend", () => ({
  KindLegend: () => <div data-testid="kind-legend" />,
}));

import { SceneSurface } from "./SceneSurface";

import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { useLensStore } from "@/features/datasets/lens/lensStore";
import {
  SCENE_CHROME_ZONES,
  SCENE_ZONE_ATTR,
  type SceneChromeId,
} from "@/features/shell/zones/sceneZones";
import { TOUR_ANCHOR_ATTR } from "@/features/tour/tourAnchors";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";
import { useTourStore } from "@/features/tour/tourStore";

const startTour = () =>
  useTourStore.setState({
    status: "running",
    activeSequenceId: "seq-1",
    stepIndex: 0,
    gateLatched: false,
    baseline: { structural: 0, disabled: 0, settled: false },
    reconciling: false,
  });

describe("SceneSurface chrome wiring", () => {
  beforeEach(() => {
    useTourStore.setState({ status: "idle", activeSequenceId: undefined, stepIndex: 0 });
  });

  afterEach(cleanup);

  it("mounts the path-mode banner, run-feedback chip, and kind legend", () => {
    render(<SceneSurface sourceId="source-1" />);

    expect(screen.getByTestId("path-mode-banner")).toBeTruthy();
    expect(screen.getByTestId("run-feedback-chip")).toBeTruthy();
    expect(screen.getByTestId("kind-legend")).toBeTruthy();
  });

  it("paints the canvas colour behind the scene, so light and dark match before the first frame (#131)", () => {
    const { container } = render(<SceneSurface sourceId="source-1" />);
    expect((container.firstElementChild as HTMLElement).className).toContain("bg-slate-950");
  });

  // #186: `overflow: hidden` still scrolls when a menu opens or something past the edge takes
  // focus, and the chrome then stayed shifted (14 px at 375 px, 66 px at 768 px) until a reload.
  it("clips the Scene instead of hiding its overflow, so nothing can scroll it sideways", () => {
    const { container } = render(<SceneSurface sourceId="source-1" />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.classList.contains("overflow-clip")).toBe(true);
    expect(root.classList.contains("overflow-hidden")).toBe(false);
  });

  it("shows the empty Scene's card in a browser tab", () => {
    render(<SceneSurface sourceId="source-1" />);
    expect(screen.getByTestId("scene-empty-state")).toBeTruthy();
  });

  // Ticket semantra/obsidian-demo/142: inside Obsidian the Scene opens on a bare canvas.
  it("opens on a bare canvas inside Obsidian, with no empty Scene card", () => {
    const undoHost = setHost({ ...browserHost, kind: "obsidian" });
    try {
      const { container } = render(<SceneSurface sourceId="source-1" />);
      expect(container.innerHTML).not.toBe("");
      expect(screen.queryByText(/went wrong/i)).toBeNull();
      expect(screen.queryByTestId("scene-empty-state")).toBeNull();
    } finally {
      undoHost();
    }
  });

  it("retired the legacy inline path indicator (PathModeBanner owns that chrome)", () => {
    render(<SceneSurface sourceId="source-1" />);

    expect(screen.queryByText("Path Draw Mode Active")).toBeNull();
  });

  // MOUNT POINT. SceneEmptyState returns null the moment the graph has nodes,
  // so a tour runner mounted inside it would unmount at the exact instant beat 1
  // succeeded. It mounts on the Scene's own root instead, beside the chrome and never in a zone.
  it("mounts the tour runner on the Scene itself, outside SceneEmptyState and every zone", async () => {
    startTour();
    const { container } = render(<SceneSurface sourceId="source-1" />);

    const runner = await screen.findByTestId("tour-runner");
    const emptyState = screen.getByTestId("scene-empty-state");

    expect(emptyState.contains(runner)).toBe(false);
    for (const zone of document.querySelectorAll(`[${SCENE_ZONE_ATTR}]`)) {
      expect(zone.contains(runner)).toBe(false);
    }
    expect((container.firstElementChild as HTMLElement).contains(runner)).toBe(true);
  });

  // The runner sits inside the shell boundary: a crash in it shows the shell's alert, not a blank Scene.
  it("catches a tour runner that throws in the shell error boundary", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    tourRunnerCrash.throws = true;
    try {
      startTour();
      render(<SceneSurface sourceId="source-1" />);
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("The scene controls stopped working.");
    } finally {
      tourRunnerCrash.throws = false;
      error.mockRestore();
    }
  });

  it("runs the stored demo tour upgrade on every Scene", () => {
    useUpgradeStoredDemoTour.mockClear();
    render(<SceneSurface sourceId="source-1" />);
    expect(useUpgradeStoredDemoTour).toHaveBeenCalled();
  });

  // The Timeline is a Panel (scene-ux §3): even with a step captured, no zone draws it.
  it("draws no timeline on the Scene", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: ["q"] } as never);
    try {
      render(<SceneSurface sourceId="source-1" />);
      for (const zone of document.querySelectorAll(`[${SCENE_ZONE_ATTR}]`)) {
        expect(zone.querySelector(`[${TOUR_ANCHOR_ATTR}="filmstrip"]`)).toBeNull();
      }
    } finally {
      useSequenceStore.getState().clear();
    }
  });

  // Ticket 071: Cmd-K and `/` open the palette as a centred pop-up, mounted once on the Scene's root
  // (a portalled dialog), never in a zone, for this Scene's source.
  it("mounts the command palette pop-up once, on the Scene itself and in no zone", () => {
    const { container } = render(<SceneSurface sourceId="source-1" />);
    const popups = screen.getAllByTestId("command-palette-popup");
    expect(popups).toHaveLength(1);
    expect(popups[0]!.getAttribute("data-source")).toBe("source-1");
    for (const zone of document.querySelectorAll(`[${SCENE_ZONE_ATTR}]`)) {
      expect(zone.contains(popups[0]!)).toBe(false);
    }
    expect((container.firstElementChild as HTMLElement).contains(popups[0]!)).toBe(true);
  });

  // React fires a lazy import() as soon as the ELEMENT renders, before the
  // component body can return null, so an unconditional <TourRunner/> shipped
  // Joyride to every /scene visitor. The element itself has to be gated.
  it("does not mount the tour runner at all when no tour is running", () => {
    render(<SceneSurface sourceId="source-1" />);

    expect(screen.queryByTestId("tour-runner")).toBeNull();
  });

  // #83: every overlay mounts into exactly one layout zone, the one the
  // assignment table names, so no chrome can land on top of another.
  it("mounts every piece of chrome into the zone the assignment table names", () => {
    render(<SceneSurface sourceId="source-1" />);

    const markers: Record<SceneChromeId, string> = {
      "brand-card": "brand-card",
      "shared-scene-notice": "shared-scene-notice",
      toolbar: "toolbar",
      "view-cube-slot": "view-cube-slot",
      inspector: "inspector",
      "selection-chip": "selection-chip",
      "kind-legend": "kind-legend",
      "gesture-hint": "gesture-hint",
      "path-banner": "path-mode-banner",
      "walk-hint": "walk-hint",
      "vault-shown": "vault-shown",
      "run-feedback": "run-feedback-chip",
      "job-popup": "job-popup",
      jobs: "jobs",
      simulation: "simulation",
    };

    for (const [chromeId, testId] of Object.entries(markers) as [SceneChromeId, string][]) {
      const zones = [...document.querySelectorAll(`[${SCENE_ZONE_ATTR}]`)].filter((zone) =>
        zone.contains(screen.getByTestId(testId)),
      );
      expect(zones.map((zone) => zone.getAttribute(SCENE_ZONE_ATTR)), chromeId).toEqual([
        SCENE_CHROME_ZONES[chromeId],
      ]);
    }
  });

  it("composites the Blueprint over the 3D canvas, which stays visible and in reach (#159)", () => {
    const { container } = render(<SceneSurface sourceId="source-1" />);
    const canvas = container.querySelector<HTMLElement>(`[${TOUR_ANCHOR_ATTR}="canvas"]`)!;
    expect(screen.queryByRole("region", { name: "Blueprint" })).toBeNull();

    try {
      act(() => useLensStore.getState().setOpen(true));
      const blueprint = screen.getByRole("region", { name: "Blueprint" });
      // Over the canvas, not instead of it: the canvas is untouched, and the layer and its map
      // let every press that misses a kind, chip or control through to it.
      expect(canvas.hasAttribute("inert")).toBe(false);
      expect(canvas.className).not.toContain("opacity-0");
      expect(canvas.className).not.toContain("pointer-events-none");
      expect(blueprint.className).toContain("pointer-events-none");
      expect(blueprint.querySelector("[data-blueprint-map]")?.className).not.toContain("pointer-events-auto");
      expect(canvas.compareDocumentPosition(blueprint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    } finally {
      act(() => useLensStore.getState().setOpen(false));
    }
    expect(screen.queryByRole("region", { name: "Blueprint" })).toBeNull();
  });

  it("keeps a page heading for the scene route, now that the top bar is gone", () => {
    render(<SceneSurface sourceId="source-1" />);

    const heading = screen.getByRole("heading", { level: 1, name: "Scene" });
    expect(heading.className).toContain("sr-only");
    expect(screen.queryByLabelText("Panel Toolbox")).toBeNull();
  });

  // Review I3: scene routes have no sidebar, so a crash must never take the
  // only way off the page (the chrome's Datasets link) down with it.
  it("keeps the chrome standing when the 3D canvas crashes", () => {
    canvasCrash.value = true;
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(
        <MemoryRouter>
          <SceneSurface sourceId="source-1" />
        </MemoryRouter>,
      );
      expect(screen.getByText("The 3D scene crashed.")).toBeTruthy();
      expect(screen.getByTestId("toolbar")).toBeTruthy();
      expect(screen.getByTestId("brand-card")).toBeTruthy();
    } finally {
      canvasCrash.value = false;
      consoleError.mockRestore();
    }
  });

  // No datasets page to go back to since #177: the fallback retries with the Datasets drawer open.
  it("offers the Datasets drawer when the chrome itself crashes", () => {
    toolbarCrash.value = true;
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(
        <MemoryRouter>
          <SceneSurface sourceId="source-1" />
        </MemoryRouter>,
      );
      expect(screen.getByRole("alert")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Open datasets" }));
      expect(useDatasetsDrawerStore.getState().open).toBe(true);
    } finally {
      toolbarCrash.value = false;
      useDatasetsDrawerStore.setState({ open: false });
      consoleError.mockRestore();
    }
  });
});
