import type CameraControls from "camera-controls";
import { PerspectiveCamera, Sphere, Vector3 } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fitCameraToGraph } from "@/features/scene/camera/fitCameraToGraph";
import { FRAME_SETTLE_DEBOUNCE_MS } from "@/features/scene/camera/frameNodeSetWhenReady";
import { __resetFrameOwnershipForTest } from "@/features/scene/camera/resultFraming";
import {
  USER_GESTURE_COOLDOWN_MS,
  attachUserGestureTrackingToStore,
} from "@/features/scene/camera/userGestureTracking";
import { useSimulationStore, type SimulationNode } from "@/features/scene/graph/simulation/state";
import { usePresetTuningStore } from "@/features/scene/graph/simulation/state/presetTuningStore";
import { useSimulationConfigStore } from "@/shared/store";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import type { CameraControlsImpl } from "@/shared/types/cameraControls";

const node = (id: string, x: number, y = 0, z = 0): SimulationNode =>
  ({ id, label: id, x, y, z, edgeCount: 1 }) as SimulationNode;

/** Fit's own controls double (mirrors `fitCameraToGraph.test.ts`'s `makeControls`):
 * a real listener map so the real gesture tracker can be attached exactly as
 * `CameraProvider.tsx` attaches it, plus spies on the three calls that move the
 * camera (`moveTo`/`dollyTo`/`setFocalOffset`). */
const makeControls = () => {
  const listeners = new Map<string, Set<() => void>>();
  const controls = {
    camera: new PerspectiveCamera(50),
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
  return controls;
};

describe("H3: switching physics preset frames the new layout once it settles", () => {
  const initialRuntimeState = useSimulationStore.getState();
  const detachers: Array<() => void> = [];
  let controls: ReturnType<typeof makeControls>;

  beforeEach(() => {
    vi.useFakeTimers();
    controls = makeControls();

    useSimulationStore.setState({
      presetsById: initialRuntimeState.presetsById,
      presetIds: initialRuntimeState.presetIds,
      activePresetId: "force",
      layoutMode: "force",
      nodeLookup: new Map([
        ["a", node("a", -100)],
        ["b", node("b", 100)],
      ]),
      simulationLayout: null,
    });
    useSimulationConfigStore.setState({ isDragActive: false, simulationInProgress: false });
    useCameraControlsStore.setState({
      cameraControls: controls as unknown as CameraControlsImpl,
      cameraControlsRef: null,
      cameraControlsActive: false,
      isUserGestureActive: false,
      // Production default (task 09) — also proves a forced fit bypasses
      // the manual-mode skip that gates an AUTOMATIC (non-forced) one.
      cameraMode: "manual",
      orbitTarget: null,
    });

    __resetFrameOwnershipForTest();
  });

  afterEach(() => {
    while (detachers.length > 0) detachers.pop()?.();
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    __resetFrameOwnershipForTest();
  });

  /** Flushes the dynamic imports `applyPreset` uses to reach the camera
   * seam (avoids a static import cycle through `useSimulationStore` —
   * see `presetActions.ts`'s doc). */
  const flushReframeRequest = async () => {
    await vi.dynamicImportSettled();
  };

  /**
   * `applyPreset` also runs `runOriginAlignImpulse` (unrelated to H3, an
   * existing collapse/release pulse on every preset switch), which marks
   * the simulation as settling (`simulationInProgress`) for its own
   * collapse (240ms) + release (360ms) duration before cooling down. The
   * settle-based reframe correctly waits that out too — it doesn't know or
   * care WHY the sim is still settling — so tests advance past it (600ms)
   * plus the settle debounce, with slack for the 100ms poll interval.
   */
  const SAFE_SETTLE_ADVANCE_MS = 600 + FRAME_SETTLE_DEBOUNCE_MS + 200;

  it("frames the whole graph exactly once, only after the new layout settles — via the same fitCameraToGraph path Fit uses", async () => {
    useSimulationStore.getState().applyPreset("radial");
    await flushReframeRequest();

    // Not yet — still waiting out the settle debounce (and the unrelated
    // origin-align impulse's own collapse/release pulse).
    expect(controls.moveTo).not.toHaveBeenCalled();

    vi.advanceTimersByTime(SAFE_SETTLE_ADVANCE_MS);

    expect(controls.moveTo).toHaveBeenCalledTimes(1);
    expect(controls.dollyTo).toHaveBeenCalledTimes(1);
    // fitCameraToGraph's own unconditional clear (fix round 3 minor there) —
    // confirms this really went through that path, not a "region" focus.
    expect(useCameraControlsStore.getState().orbitTarget).toBeNull();
  });

  it("a gesture after the switch cancels the pending frame (gesture wins)", async () => {
    detachers.push(attachUserGestureTrackingToStore(controls));

    useSimulationStore.getState().applyPreset("radial");
    await flushReframeRequest();

    controls.dispatch("controlstart");
    controls.dispatch("controlend");

    vi.advanceTimersByTime(SAFE_SETTLE_ADVANCE_MS + USER_GESTURE_COOLDOWN_MS);

    expect(controls.moveTo).not.toHaveBeenCalled();
  });

  it("two quick switches lead to one fit, for the last preset", async () => {
    useSimulationStore.getState().applyPreset("radial");
    await flushReframeRequest();
    useSimulationStore.getState().applyPreset("cluster");
    await flushReframeRequest();

    vi.advanceTimersByTime(SAFE_SETTLE_ADVANCE_MS);

    expect(controls.moveTo).toHaveBeenCalledTimes(1);
    expect(useSimulationStore.getState().activePresetId).toBe("cluster");
  });

  it("setting the same (already-active) preset again does not trigger a frame", async () => {
    useSimulationStore.getState().applyPreset("force"); // already active from beforeEach
    await flushReframeRequest();

    vi.advanceTimersByTime(SAFE_SETTLE_ADVANCE_MS);

    expect(controls.moveTo).not.toHaveBeenCalled();
  });

  describe("a switch an import makes (#206)", () => {
    /** A drag on the canvas that moves the camera. */
    const orbit = () => {
      controls.dispatch("controlstart");
      controls.dispatch("control");
      controls.dispatch("controlend");
    };

    beforeEach(() => {
      detachers.push(attachUserGestureTrackingToStore(controls));
      // The Scene's graph is framed, as the first import left it.
      fitCameraToGraph(controls as unknown as CameraControls, { force: true });
      controls.moveTo.mockClear();
    });

    it("leaves the camera where the person put it", async () => {
      orbit();

      // A second Dataset with a Hierarchy switches the layout to Tree (`openGrouped`).
      useSimulationStore.getState().applyPreset("radial", "import");
      await flushReframeRequest();
      vi.advanceTimersByTime(SAFE_SETTLE_ADVANCE_MS);

      expect(useSimulationStore.getState().activePresetId).toBe("radial");
      expect(controls.moveTo).not.toHaveBeenCalled();
    });

    it("still reframes when the camera is where the last Fit left it", async () => {
      useSimulationStore.getState().applyPreset("radial", "import");
      await flushReframeRequest();
      vi.advanceTimersByTime(SAFE_SETTLE_ADVANCE_MS);

      expect(controls.moveTo).toHaveBeenCalledTimes(1);
    });

    it("still reframes with Follow graph on, whatever the person did with the camera", async () => {
      orbit();
      useCameraControlsStore.setState({ cameraMode: "nudge" });

      useSimulationStore.getState().applyPreset("radial", "import");
      await flushReframeRequest();
      vi.advanceTimersByTime(SAFE_SETTLE_ADVANCE_MS);

      expect(controls.moveTo).toHaveBeenCalledTimes(1);
    });

    it("does not change a preset the person presses: that reframes, moved camera or not", async () => {
      orbit();

      useSimulationStore.getState().applyPreset("radial");
      await flushReframeRequest();
      vi.advanceTimersByTime(SAFE_SETTLE_ADVANCE_MS);

      expect(controls.moveTo).toHaveBeenCalledTimes(1);
    });
  });

  it("fix round 2: produces the SAME framing sphere and camera end state as pressing Fit — tighter than the full-sphere frame, not dominated by outliers", async () => {
    // 100 core nodes on a ring of radius 100 + 3 outliers flung to radius
    // 1000 — the exact shape of "a physics preset flings a few nodes", the
    // owner's original complaint, now reproduced through a real preset
    // switch rather than a synthetic fixture handed straight to a helper.
    // (Not a 30-total/3-outlier fixture: nearest-rank P95 over N points
    // keeps ceil(0.95*N) of them, so 3 outliers are excluded only once they
    // are under 5% of the total — 3-in-30 is 10%, so 2 of the 3 would still
    // land inside the "kept" 95% band and the robust radius would stay
    // close to the full one, defeating the point of this test. 3-in-103 is
    // ~2.9%, comfortably under 5% — the same proportions H2's own
    // `framingScale.test.ts` fixture uses.)
    const entries = new Map<string, SimulationNode>();
    for (let i = 0; i < 100; i += 1) {
      const angle = (2 * Math.PI * i) / 100;
      entries.set(`core-${i}`, node(`core-${i}`, Math.cos(angle) * 100, Math.sin(angle) * 100, 0));
    }
    for (let i = 0; i < 3; i += 1) {
      const angle = (2 * Math.PI * i) / 3;
      entries.set(`far-${i}`, node(`far-${i}`, Math.cos(angle) * 1000, Math.sin(angle) * 1000, 0));
    }
    useSimulationStore.setState({ nodeLookup: entries });

    useSimulationStore.getState().applyPreset("radial");
    await flushReframeRequest();
    vi.advanceTimersByTime(SAFE_SETTLE_ADVANCE_MS);

    expect(controls.moveTo).toHaveBeenCalledTimes(1);
    const afterSwitchTarget = controls.moveTo.mock.calls[0] as [number, number, number, boolean];
    const afterSwitchDolly = controls.dollyTo.mock.calls[0][0] as number;

    // An explicit Fit press right after, on an independent controls double,
    // from the identical (now-settled) node set.
    const fitControls = makeControls();
    fitCameraToGraph(fitControls as unknown as CameraControls, { force: true });

    expect(fitControls.moveTo).toHaveBeenCalledTimes(1);
    const afterFitTarget = fitControls.moveTo.mock.calls[0] as [number, number, number, boolean];
    const afterFitDolly = fitControls.dollyTo.mock.calls[0][0] as number;

    // Same target and same dolly distance (within float tolerance) — not
    // just the same orbitTarget/minDistance, the actual sphere Fit computed.
    for (let axis = 0; axis < 3; axis += 1) {
      expect(afterSwitchTarget[axis]).toBeCloseTo(afterFitTarget[axis] as number, 5);
    }
    expect(afterSwitchDolly).toBeCloseTo(afterFitDolly, 5);

    // And both are clearly TIGHTER than the full, outlier-inclusive sphere
    // would produce — proves this isn't passing by both happening to be
    // wide. `boundingSphereForNodeIds` (C1: intentionally unchanged, still
    // full) over the same points stands in for "what H3 used to do before
    // fix round 2" and for "what any full-sphere consumer computes".
    const allPoints = [...entries.values()].map((n) => new Vector3(n.x, n.y, n.z));
    const fullSphere = new Sphere().setFromPoints(allPoints);
    const camera = fitControls.camera as PerspectiveCamera;
    const halfFovSin = Math.sin((camera.fov * Math.PI) / 180 / 2);
    const fullSphereDolly = (fullSphere.radius * 1.3) / halfFovSin;

    expect(fullSphere.radius).toBeGreaterThan(900); // sanity: outliers dominate the full sphere
    expect(afterFitDolly).toBeLessThan(fullSphereDolly * 0.5);
    expect(afterSwitchDolly).toBeLessThan(fullSphereDolly * 0.5);
  });
});

describe("kept strengths (bottom strip tuning) ride on applyPreset and resetConfig", () => {
  const initialRuntimeState = useSimulationStore.getState();
  const initialConfig = useSimulationConfigStore.getState();
  const chargeStrength = () =>
    (useSimulationConfigStore.getState().forceSpecs.find((spec) => spec.id === "charge")?.params as { strength: number })
      .strength;

  afterEach(() => {
    usePresetTuningStore.setState({ strengths: {} });
    useSimulationStore.setState(initialRuntimeState, true);
    useSimulationConfigStore.setState(initialConfig, true);
  });

  it("applies a kept strength with the preset, and resetConfig brings the shipped one back", () => {
    useSimulationStore.setState({ nodeLookup: new Map() });
    usePresetTuningStore.getState().setStrength("force", ["charge"], "strength", -400);

    useSimulationStore.getState().applyPreset("force");
    expect(chargeStrength()).toBe(-400);

    useSimulationStore.getState().resetConfig();
    expect(chargeStrength()).toBe(-40);
    expect(usePresetTuningStore.getState().strengths.force).toBeUndefined();
  });
});
