import type CameraControls from "camera-controls";
import { PerspectiveCamera } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fitCameraToGraph, refitIfStillFitted, resetLastFitForTests } from "./fitCameraToGraph";
import { REFIT_SETTLE_MS, watchSceneFrame } from "./refitOnSceneChange";

import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { useSceneObstructionsStore, type SceneObstructions } from "@/features/shell/obstructions/sceneObstructions";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import type { CameraControlsImpl } from "@/shared/types/cameraControls";

const makeControls = () => {
  const spies = {
    moveTo: vi.fn(),
    dollyTo: vi.fn(),
    setFocalOffset: vi.fn(),
  };
  const controls = {
    camera: new PerspectiveCamera(50),
    ...spies,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  } as unknown as CameraControls;
  return { controls, ...spies };
};

const box = (rightDockWidth: number): SceneObstructions => ({
  width: 1000,
  height: 1000,
  top: 0,
  bottom: 1000,
  rightDock: rightDockWidth > 0 ? { x: 1000 - rightDockWidth, y: 0, width: rightDockWidth, height: 1000 } : null,
});

describe("the graph stays centred when the Scene's free area changes (#205)", () => {
  let stop: () => void;
  let spies: ReturnType<typeof makeControls>;
  let controls: CameraControls;

  beforeEach(() => {
    vi.useFakeTimers();
    resetLastFitForTests();
    useSimulationStore.setState({
      nodeLookup: new Map([
        ["a", { id: "a", label: "A", x: -100, y: 0, z: 0 }],
        ["b", { id: "b", label: "B", x: 100, y: 0, z: 0 }],
      ]),
      simulationLayout: null,
    });
    spies = makeControls();
    controls = spies.controls;
    useCameraControlsStore.setState({
      cameraControls: controls as unknown as CameraControlsImpl,
      cameraControlsRef: null,
      isUserGestureActive: false,
      cameraControlsActive: false,
      cameraMode: "manual",
      orbitTarget: null,
    });
    useSceneObstructionsStore.setState({ obstructions: box(0) });
    stop = watchSceneFrame();
  });

  afterEach(() => {
    stop();
    useSceneObstructionsStore.setState({ obstructions: null });
    vi.useRealTimers();
  });

  const change = (obstructions: SceneObstructions) => {
    useSceneObstructionsStore.setState({ obstructions });
    vi.advanceTimersByTime(REFIT_SETTLE_MS + 1);
  };

  it("re-fits into what is left once a Panel opens, when the graph was fitted", () => {
    fitCameraToGraph(controls, { force: true });
    spies.dollyTo.mockClear();
    spies.setFocalOffset.mockClear();

    change(box(400));

    expect(spies.dollyTo).toHaveBeenCalledTimes(1);
    const [x] = spies.setFocalOffset.mock.calls[0] as number[];
    // The camera shifts right so the graph lands in the left 60%.
    expect(x).toBeGreaterThan(0);
  });

  it("re-fits again when the Panel closes", () => {
    fitCameraToGraph(controls, { force: true });
    change(box(400));
    spies.setFocalOffset.mockClear();

    change(box(0));

    expect(spies.setFocalOffset).toHaveBeenCalledTimes(1);
    expect((spies.setFocalOffset.mock.calls[0] as number[])[0]).toBeCloseTo(0, 6);
  });

  it("leaves a view the person framed by hand alone", () => {
    fitCameraToGraph(controls, { force: true });
    useCameraControlsStore.getState().bumpCameraMoveGeneration();
    spies.moveTo.mockClear();

    change(box(400));

    expect(spies.moveTo).not.toHaveBeenCalled();
  });

  it("does nothing before any Fit", () => {
    change(box(400));
    expect(spies.moveTo).not.toHaveBeenCalled();
    expect(refitIfStillFitted()).toBe(false);
  });
});
