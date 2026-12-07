import type CameraControls from "camera-controls";
import { PerspectiveCamera } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cancelFlattenReframe, switchDimensionality } from "./dimensionalityReframe";
import { fitCameraToGraph } from "./fitCameraToGraph";
import { FRAME_SETTLE_DEBOUNCE_MS, POSITION_POLL_INTERVAL_MS } from "./frameNodeSetWhenReady";
import { __resetFrameOwnershipForTest, claimFrameRequest } from "./resultFraming";
import { USER_GESTURE_COOLDOWN_MS, attachUserGestureTrackingToStore } from "./userGestureTracking";

import { PLANE_CONSTRAINT_SETTLE_MS } from "@/features/scene/graph/simulation/forces/planeConstraintForce";
import { useSimulationStore, type SimulationNode } from "@/features/scene/graph/simulation/state";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import { useSimulationConfigStore } from "@/shared/store/simulationConfigStore";
import type { CameraControlsImpl } from "@/shared/types/cameraControls";

const node = (id: string, x: number, y = 0, z = 0): SimulationNode =>
  ({ id, label: id, x, y, z, edgeCount: 1 }) as SimulationNode;

/** Fit's controls double (as in `fitCameraToGraph.test.ts`): spies on the
 * three calls a Fit makes, and a real listener map for the gesture tracker. */
const makeControls = () => {
  const listeners = new Map<string, Set<() => void>>();
  return {
    camera: new PerspectiveCamera(35, 16 / 10),
    moveTo: vi.fn(),
    dollyTo: vi.fn(),
    setFocalOffset: vi.fn(),
    addEventListener: vi.fn((type: string, listener: () => void) => {
      (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(listener);
    }),
    removeEventListener: vi.fn((type: string, listener: () => void) => {
      listeners.get(type)?.delete(listener);
    }),
    dispatch: (type: string) => {
      for (const listener of Array.from(listeners.get(type) ?? [])) listener();
    },
  };
};

/** Past the flatten glide, one poll and the settle debounce, with slack. */
const PAST_THE_SETTLE_MS = PLANE_CONSTRAINT_SETTLE_MS + POSITION_POLL_INTERVAL_MS + FRAME_SETTLE_DEBOUNCE_MS + 100;

describe("the 2D toggle flattens, then frames once (#108, audit M3)", () => {
  const detachers: Array<() => void> = [];
  let controls: ReturnType<typeof makeControls>;

  beforeEach(() => {
    vi.useFakeTimers();
    controls = makeControls();
    useSimulationStore.setState({
      nodeLookup: new Map([
        ["a", node("a", -300)],
        ["b", node("b", 300)],
      ]),
      simulationLayout: null,
    });
    useSimulationConfigStore.setState({ isDragActive: false, simulationInProgress: false });
    useSimulationConfigStore.getState().setDimensionality(3);
    useCameraControlsStore.setState({
      cameraControls: controls as unknown as CameraControlsImpl,
      cameraControlsRef: null,
      cameraControlsActive: false,
      isUserGestureActive: false,
      cameraMode: "manual",
      orbitTarget: null,
    });
    __resetFrameOwnershipForTest();
  });

  afterEach(() => {
    while (detachers.length > 0) detachers.pop()?.();
    cancelFlattenReframe();
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    __resetFrameOwnershipForTest();
    useSimulationConfigStore.getState().setDimensionality(3);
  });

  it("frames the flattened graph exactly once, after the glide onto the plane settles", () => {
    switchDimensionality(2);
    expect(useSimulationConfigStore.getState().dimensionality).toBe(2);

    // Nothing while the nodes are still gliding onto the plane.
    vi.advanceTimersByTime(PLANE_CONSTRAINT_SETTLE_MS - 1);
    expect(controls.moveTo).not.toHaveBeenCalled();

    vi.advanceTimersByTime(PAST_THE_SETTLE_MS);
    expect(controls.moveTo).toHaveBeenCalledTimes(1);
    expect(controls.moveTo).toHaveBeenCalledWith(0, 0, 0, true);
    expect(controls.dollyTo).toHaveBeenCalledTimes(1);
    // Fit's own path: the whole-graph orbit target.
    expect(useCameraControlsStore.getState().orbitTarget).toBeNull();

    vi.advanceTimersByTime(PAST_THE_SETTLE_MS * 4);
    expect(controls.moveTo).toHaveBeenCalledTimes(1);
  });

  it("still waits for the layout to stop moving after the glide, bounded", () => {
    useSimulationConfigStore.setState({ simulationInProgress: true });
    switchDimensionality(2);

    vi.advanceTimersByTime(PAST_THE_SETTLE_MS);
    expect(controls.moveTo).not.toHaveBeenCalled();

    useSimulationConfigStore.setState({ simulationInProgress: false });
    vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS + FRAME_SETTLE_DEBOUNCE_MS + 100);
    expect(controls.moveTo).toHaveBeenCalledTimes(1);
  });

  it("leaves the camera alone when the user drags it during the glide", () => {
    detachers.push(attachUserGestureTrackingToStore(controls));
    switchDimensionality(2);

    vi.advanceTimersByTime(1000);
    controls.dispatch("controlstart");
    controls.dispatch("control");
    controls.dispatch("controlend");

    vi.advanceTimersByTime(PAST_THE_SETTLE_MS * 2);
    expect(controls.moveTo).not.toHaveBeenCalled();
    expect(controls.dollyTo).not.toHaveBeenCalled();
  });

  it("leaves the camera alone after a single wheel tick during the glide", () => {
    detachers.push(attachUserGestureTrackingToStore(controls));
    switchDimensionality(2);

    vi.advanceTimersByTime(1000);
    controls.dispatch("control"); // camera-controls never brackets a wheel zoom

    vi.advanceTimersByTime(PAST_THE_SETTLE_MS * 2 + USER_GESTURE_COOLDOWN_MS);
    expect(controls.moveTo).not.toHaveBeenCalled();
  });

  it("an explicit Fit during the glide replaces it: one move, not two", () => {
    switchDimensionality(2);
    vi.advanceTimersByTime(1000);

    fitCameraToGraph(controls as unknown as CameraControls, { force: true });
    expect(controls.moveTo).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(PAST_THE_SETTLE_MS * 2);
    expect(controls.moveTo).toHaveBeenCalledTimes(1);
  });

  it("a newer frame (a query result) during the glide takes over", () => {
    switchDimensionality(2);
    vi.advanceTimersByTime(1000);

    const newer = vi.fn();
    claimFrameRequest(["a"], newer);

    vi.advanceTimersByTime(PAST_THE_SETTLE_MS * 2);
    expect(newer).toHaveBeenCalledTimes(1);
    expect(controls.moveTo).not.toHaveBeenCalled();
  });

  it("going back to 3D before it settles drops the frame", () => {
    switchDimensionality(2);
    vi.advanceTimersByTime(1000);
    switchDimensionality(3);

    vi.advanceTimersByTime(PAST_THE_SETTLE_MS * 2);
    expect(useSimulationConfigStore.getState().dimensionality).toBe(3);
    expect(controls.moveTo).not.toHaveBeenCalled();
  });

  it("leaving 2D never moves the camera", () => {
    useSimulationConfigStore.getState().setDimensionality(2);
    switchDimensionality(3);

    vi.advanceTimersByTime(PAST_THE_SETTLE_MS * 2);
    expect(controls.moveTo).not.toHaveBeenCalled();
  });

  it("choosing the dimension that is already on does nothing", () => {
    switchDimensionality(3);
    vi.advanceTimersByTime(PAST_THE_SETTLE_MS * 2);
    expect(controls.moveTo).not.toHaveBeenCalled();
  });

  it("two quick toggles into 2D frame once", () => {
    switchDimensionality(2);
    vi.advanceTimersByTime(500);
    switchDimensionality(3);
    switchDimensionality(2);

    vi.advanceTimersByTime(PAST_THE_SETTLE_MS * 2);
    expect(controls.moveTo).toHaveBeenCalledTimes(1);
  });
});
