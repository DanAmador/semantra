import RealCameraControls, { type default as CameraControls } from "camera-controls";
import {
  Box3,
  MathUtils,
  Matrix4,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  Sphere,
  Spherical,
  Vector2,
  Vector3,
  Vector4,
} from "three";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createCameraDirector } from "./cameraDirector";
import { FIT_FILL, fitCameraToGraph, keepGraphInView, personMovedCameraSinceFit } from "./fitCameraToGraph";
import { FRAME_SETTLE_DEBOUNCE_MS } from "./frameNodeSetWhenReady";
import { FRAMING_RADIUS_FLOOR } from "./framingRadius";
import { __resetFrameOwnershipForTest, claimFrameRequest } from "./resultFraming";
import { USER_GESTURE_COOLDOWN_MS, attachUserGestureTrackingToStore } from "./userGestureTracking";

import { groupSinkDescriptorId } from "@/entities/query/model/semanticQuery";
import type { AllIntents } from "@/features/interaction/intents";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { useSceneObstructionsStore } from "@/features/shell/obstructions/sceneObstructions";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import { useCameraDirectorStore } from "@/shared/store/cameraDirectorStore";
import { useSimulationConfigStore } from "@/shared/store/simulationConfigStore";
import type { CameraControlsImpl } from "@/shared/types/cameraControls";

// The real camera-controls, for the one case that needs a turn in flight. It
// only needs `DOMRect` for its element rect, which the node test environment lacks.
beforeAll(() => {
  const globals = globalThis as unknown as { DOMRect?: unknown };
  globals.DOMRect ??= class {
    x = 0;
    y = 0;
    width = 0;
    height = 0;
    top = 0;
    left = 0;
    right = 0;
    bottom = 0;
  };
  RealCameraControls.install({
    THREE: { Box3, MathUtils: { clamp: MathUtils.clamp }, Matrix4, Quaternion, Raycaster, Sphere, Spherical, Vector2, Vector3, Vector4 },
  });
});

/** Fit's controls, with a real listener map so the REAL gesture tracker can
 * be attached to them exactly as `CameraProvider.tsx` attaches it. Spies on
 * the three calls a Fit makes (`moveTo`, `dollyTo`, `setFocalOffset`). */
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
  return controls as typeof controls & CameraControls;
};

/** The store types its controls as drei's bundled class; the double stands in for either. */
const asStoreControls = (controls: ReturnType<typeof makeControls>) => controls as unknown as CameraControlsImpl;

const seedSimulationNodes = () => {
  useSimulationStore.setState({
    nodeLookup: new Map([
      ["a", { id: "a", label: "A", x: -100, y: 0, z: 0 }],
      ["b", { id: "b", label: "B", x: 100, y: 0, z: 0 }],
    ]),
    simulationLayout: null,
  });
};

/** A worker-synced layout (what `useSimulationWorker` keeps current) holding
 * one position per node, in `nodeIds` order. */
const liveLayout = (positions: Record<string, [number, number, number]>) => {
  const nodeIds = Object.keys(positions);
  const buffer = new Float32Array(nodeIds.length * 4);
  nodeIds.forEach((id, index) => {
    buffer.set([...positions[id], 1], index * 4);
  });
  return {
    nodeCount: nodeIds.length,
    linkCount: 0,
    generation: 1,
    nodeIds,
    nodeIndexById: new Map(nodeIds.map((id, index) => [id, index])),
    positions: buffer,
    velocities: new Float32Array(nodeIds.length * 4),
    fixed: new Float32Array(nodeIds.length * 4),
    nodeMeta: new Float32Array(nodeIds.length * 4),
    links: new Uint32Array(0),
  };
};

describe("fitCameraToGraph", () => {
  const detachers: Array<() => void> = [];
  /** Real tracker on the fit controls, wired to the real store. */
  const trackGestures = (controls: ReturnType<typeof makeControls>) => {
    detachers.push(attachUserGestureTrackingToStore(controls));
  };

  beforeEach(() => {
    seedSimulationNodes();
    useCameraControlsStore.setState({
      cameraControls: null,
      cameraControlsRef: null,
      cameraControlsActive: false,
      cameraControlsEnabled: true,
      isUserGestureActive: false,
      cameraMode: "nudge",
      orbitTarget: null,
    });
  });

  afterEach(() => {
    while (detachers.length > 0) detachers.pop()?.();
    useCameraDirectorStore.getState().setDirector(null);
  });

  it("returns false in manual mode for non-forced fits", () => {
    const controls = makeControls();
    useCameraControlsStore.setState({ cameraMode: "manual" });

    expect(fitCameraToGraph(controls)).toBe(false);
    expect(controls.moveTo).not.toHaveBeenCalled();
  });

  it("succeeds in manual mode for forced fits", () => {
    const controls = makeControls();
    useCameraControlsStore.setState({ cameraMode: "manual" });

    expect(fitCameraToGraph(controls, { force: true })).toBe(true);
    expect(controls.moveTo).toHaveBeenCalledTimes(1);
  });

  describe("goes through the shared framing clamp", () => {
    /**
     * How far from its middle the framed extent reaches on the double's
     * square canvas: Fit's own fill and lens math, so the test pins what it
     * framed.
     */
    const framedHalfExtent = (controls: ReturnType<typeof makeControls>) => {
      const distance = controls.dollyTo.mock.calls[0][0] as number;
      const halfFovTan = Math.tan(((controls.camera as PerspectiveCamera).fov * Math.PI) / 180 / 2);
      return distance * halfFovTan * FIT_FILL;
    };

    it("frames a one-node graph with visible context, not a close-up of the node", () => {
      useSimulationStore.setState({
        nodeLookup: new Map([["solo", { id: "solo", label: "Solo", x: 30, y: 0, z: 0 }]]),
      });
      const controls = makeControls();

      expect(fitCameraToGraph(controls, { force: true })).toBe(true);

      expect(controls.moveTo).toHaveBeenCalledWith(30, 0, 0, true);
      expect(framedHalfExtent(controls)).toBeCloseTo(FRAMING_RADIUS_FLOOR);
    });

    it("frames where the nodes are NOW (worker-synced layout), not their stale spawn seeds", () => {
      // nodeLookup's node objects are frozen at the last simulation rebuild;
      // the worker has since moved the lone node from x=30 to x=-200.
      useSimulationStore.setState({
        nodeLookup: new Map([["solo", { id: "solo", label: "Solo", x: 30, y: 0, z: 0 }]]),
        simulationLayout: liveLayout({ solo: [-200, 40, 10] }),
      });
      const controls = makeControls();

      expect(fitCameraToGraph(controls, { force: true })).toBe(true);

      expect(controls.moveTo).toHaveBeenCalledWith(-200, 40, 10, true);
    });

    it("leaves a graph that is already large enough framed as-is", () => {
      useSimulationStore.setState({
        nodeLookup: new Map([
          ["a", { id: "a", label: "A", x: -1200, y: 0, z: 0 }],
          ["b", { id: "b", label: "B", x: 1200, y: 0, z: 0 }],
        ]),
      });
      const controls = makeControls();

      fitCameraToGraph(controls, { force: true });

      expect(framedHalfExtent(controls)).toBeCloseTo(1200);
    });
  });

  it("cancels automatic fits when controls are active", () => {
    const controls = makeControls();
    useCameraControlsStore.setState({ cameraControlsActive: true, cameraMode: "nudge" });

    expect(fitCameraToGraph(controls)).toBe(false);
    expect(controls.moveTo).not.toHaveBeenCalled();
    expect(controls.addEventListener).not.toHaveBeenCalled();
  });

  describe("explicit Fit (force) acts now unless the USER is moving the camera (fix round 4)", () => {
    it("runs immediately during a programmatic transition (cameraControlsActive is set by the frame's own animation)", () => {
      // In manual mode CameraProvider's markActiveFromUpdate sets
      // cameraControlsActive on every camera 'update', including an
      // auto-frame's own animation. RunFeedbackChip shows Fit exactly then,
      // so waiting on that flag made the button look dead.
      const controls = makeControls();
      trackGestures(controls);
      useCameraControlsStore.setState({ cameraMode: "manual", cameraControlsActive: true });

      expect(fitCameraToGraph(controls, { force: true })).toBe(true);

      expect(controls.moveTo).toHaveBeenCalledTimes(1);
      expect(controls.dollyTo).toHaveBeenCalledTimes(1);
    });

    it("supersedes an in-flight programmatic frame, so its next leg cannot undo the Fit", async () => {
      const controls = makeControls();
      useCameraControlsStore.setState({ cameraMode: "manual", cameraControlsActive: true });

      let resolveFirstLeg: () => void = () => {};
      const directorControls = {
        camera: new PerspectiveCamera(35, 16 / 9),
        distance: 1000,
        isOrthographicCamera: () => false,
        getPosition: (out: Vector3) => out.set(0, 0, 500),
        getTarget: (out: Vector3) => out.set(0, 0, 0),
        setLookAt: vi.fn(
          () =>
            new Promise<void>((resolve) => {
              resolveFirstLeg = resolve;
            })
        ),
        setOrbitPoint: vi.fn(),
        update: vi.fn(),
        fitToSphere: vi.fn().mockResolvedValue(undefined),
        zoomTo: vi.fn().mockResolvedValue(undefined),
        moveTo: vi.fn().mockResolvedValue(undefined),
        dollyTo: vi.fn().mockResolvedValue(undefined),
        setFocalOffset: vi.fn().mockResolvedValue(undefined),
      };
      const director = createCameraDirector({
        current: directorControls as unknown as CameraControlsImpl,
      });
      useCameraDirectorStore.getState().setDirector(director);

      const frame = director.focusAndFrameSphere(
        { x: 0, y: 0, z: 0 },
        new Sphere(new Vector3(0, 0, 0), 50),
        { insets: { top: 0, right: 0.3, bottom: 0, left: 0 } }
      );

      fitCameraToGraph(controls, { force: true });
      expect(controls.moveTo).toHaveBeenCalledTimes(1); // immediate

      resolveFirstLeg(); // the frame's first leg comes to rest
      await frame;

      expect(directorControls.fitToSphere).not.toHaveBeenCalled();
      expect(directorControls.moveTo).not.toHaveBeenCalled();
      expect(directorControls.setFocalOffset).not.toHaveBeenCalled();
    });

    it("defers during a REAL user drag, then runs once on controlend", () => {
      const controls = makeControls();
      trackGestures(controls);

      controls.dispatch("controlstart");
      expect(fitCameraToGraph(controls, { force: true })).toBe(true);
      expect(controls.moveTo).not.toHaveBeenCalled();
      expect(controls.dollyTo).not.toHaveBeenCalled();

      controls.dispatch("controlend");
      expect(controls.moveTo).toHaveBeenCalledTimes(1);
      expect(controls.dollyTo).toHaveBeenCalledTimes(1);

      // The deferral is one-shot: a later gesture does not re-run it.
      controls.dispatch("controlstart");
      controls.dispatch("controlend");
      expect(controls.moveTo).toHaveBeenCalledTimes(1);
    });

    it("defers during a wheel gesture until its cooldown ends (wheel never fires controlend)", () => {
      vi.useFakeTimers();
      try {
        const controls = makeControls();
        trackGestures(controls);

        controls.dispatch("control"); // wheel tick
        fitCameraToGraph(controls, { force: true });
        expect(controls.moveTo).not.toHaveBeenCalled();

        vi.advanceTimersByTime(USER_GESTURE_COOLDOWN_MS + 10);
        expect(controls.moveTo).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it("a second Fit during the same drag replaces the first instead of stacking", () => {
      const first = makeControls();
      const second = makeControls();
      trackGestures(first);

      first.dispatch("controlstart");
      fitCameraToGraph(first, { force: true });
      fitCameraToGraph(second, { force: true });
      first.dispatch("controlend");

      expect(first.moveTo).not.toHaveBeenCalled();
      expect(second.moveTo).toHaveBeenCalledTimes(1);
    });

    describe("a result frame still waiting to land", () => {
      const dispatched: AllIntents[] = [];

      beforeEach(() => {
        vi.useFakeTimers();
        dispatched.length = 0;
        useSimulationConfigStore.setState({ isDragActive: false, simulationInProgress: false });
        __resetFrameOwnershipForTest();
        useInteractionHubStore.getState().registry.clear();
        useInteractionHubStore.getState().registerHandler("probe", {
          canHandle: () => true,
          handle: (intent) => {
            dispatched.push(intent);
            return false;
          },
        });
      });

      afterEach(() => {
        vi.runOnlyPendingTimers();
        vi.useRealTimers();
        useInteractionHubStore.getState().registry.clear();
        __resetFrameOwnershipForTest();
      });

      it("is cancelled by an explicit Fit, so it cannot pull the camera back a moment later", () => {
        const controls = makeControls();
        claimFrameRequest(["a", "b"]); // positions ready, settle debounce pending

        fitCameraToGraph(controls, { force: true });
        vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS * 4);

        expect(controls.moveTo).toHaveBeenCalledTimes(1);
        expect(dispatched).toHaveLength(0);
      });

      it("is left alone by an automatic (non-forced) fit", () => {
        const controls = makeControls();
        claimFrameRequest(["a", "b"]);

        fitCameraToGraph(controls); // nudge mode, not active: runs
        vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS * 4);

        expect(controls.moveTo).toHaveBeenCalledTimes(1);
        expect(dispatched).toHaveLength(1);
      });
    });
  });

  describe("frames into the part of the canvas the chrome leaves free (#108)", () => {
    afterEach(() => {
      useSceneObstructionsStore.setState({ obstructions: null });
    });

    const halfFovTan = (controls: ReturnType<typeof makeControls>) =>
      Math.tan((((controls.camera as PerspectiveCamera).fov / 2) * Math.PI) / 180);

    it("with nothing measured, frames as before in one move, and clears a focal offset left by an earlier frame", () => {
      const controls = makeControls();

      fitCameraToGraph(controls, { force: true });

      // Slides to the centre (keeping the view direction) and dollies to
      // Fit's own padded distance; the offset goes back to zero.
      expect(controls.moveTo).toHaveBeenCalledWith(0, 0, 0, true);
      expect(controls.dollyTo).toHaveBeenCalledTimes(1);
      expect(controls.setFocalOffset).toHaveBeenCalledWith(0, 0, 0, true);
    });

    it("centres the graph between the chrome, clear of an open dock, and sizes it to that area", () => {
      const plain = makeControls();
      fitCameraToGraph(plain, { force: true });
      const plainDistance = plain.dollyTo.mock.calls[0][0] as number;

      // A square canvas (the double's camera is square too): the top chrome
      // ends at 10%, the bottom console starts at 80%, and an open dock card
      // covers the right 30%.
      useSceneObstructionsStore.setState({
        obstructions: {
          width: 1000,
          height: 1000,
          top: 100,
          bottom: 800,
          rightDock: { x: 700, y: 110, width: 290, height: 680 },
        },
      });
      const controls = makeControls();

      fitCameraToGraph(controls, { force: true });

      // The free area is 70% by 70%: framed from 1/0.7 as far, so the graph
      // keeps its margin inside it.
      const distance = controls.dollyTo.mock.calls[0][0] as number;
      expect(distance / plainDistance).toBeCloseTo(1 / 0.7, 6);
      expect(controls.moveTo).toHaveBeenCalledWith(0, 0, 0, true);
      const [offsetX, offsetY, offsetZ, animated] = controls.setFocalOffset.mock.calls[0] as number[];
      const halfHeight = distance * halfFovTan(controls);
      // The camera shifts right and down, so the graph lands left and up:
      // at the free area's centre.
      expect(offsetX).toBeCloseTo(0.3 * halfHeight, 6);
      expect(offsetY).toBeCloseTo((0.2 - 0.1) * halfHeight, 6);
      expect(offsetZ).toBe(0);
      expect(animated).toBe(true);
    });

    it("jumps under reduced motion (the caller's choice), all three moves together", () => {
      const controls = makeControls();

      fitCameraToGraph(controls, { force: true, enableTransition: false });

      expect(controls.moveTo).toHaveBeenCalledWith(0, 0, 0, false);
      expect(controls.dollyTo.mock.calls[0][1]).toBe(false);
      expect(controls.setFocalOffset).toHaveBeenCalledWith(0, 0, 0, false);
    });
  });

  describe("frames what the graph shows from where the camera looks (#206)", () => {
    const tanHalfFov = (controls: ReturnType<typeof makeControls>) =>
      Math.tan((((controls.camera as PerspectiveCamera).fov / 2) * Math.PI) / 180);
    const seed = (nodes: Array<[string, number, number, number]>) =>
      useSimulationStore.setState({
        nodeLookup: new Map(nodes.map(([id, x, y, z]) => [id, { id, label: id, x, y, z }])),
        simulationLayout: null,
      });
    /** `count` nodes on a ring in the plane the camera faces. */
    const ring = (count: number, radius: number): Array<[string, number, number, number]> =>
      Array.from({ length: count }, (_, index) => {
        const angle = (index / count) * Math.PI * 2;
        return [`n${index}`, Math.cos(angle) * radius, Math.sin(angle) * radius, 0];
      });

    afterEach(() => {
      useSimulationConfigStore.setState({ cameraProjection: "orthographic" });
    });

    it("sizes the frame by the graph's extent on screen, not by the sphere around it", () => {
      // 600 wide, 1600 tall and 1000 deep. The sphere around it is 990 in
      // radius; seen from the front (the double's camera looks down -z) it
      // reaches 800 from its middle.
      seed([
        ["top", 0, 800, 0],
        ["bottom", 0, -800, 0],
        ["left", -300, 0, 0],
        ["right", 300, 0, 0],
        ["near", 0, 0, 500],
        ["far", 0, 0, -500],
      ]);
      const controls = makeControls();

      fitCameraToGraph(controls, { force: true });

      expect(controls.dollyTo.mock.calls[0][0]).toBeCloseTo(800 / (FIT_FILL * tanHalfFov(controls)), 6);
    });

    it("frames the rims of the Group by meaning sinks too, and not a sink placed by hand", () => {
      seed([
        ["top", 0, 800, 0],
        ["bottom", 0, -800, 0],
      ]);
      const sinkAt = (id: string, y: number) => ({ id, position: { x: 0, y, z: 0 }, shell: { radius01: 0.2 } });
      const spec = useSimulationConfigStore.getState().getForceSpecById("semanticSinks")!;
      const distanceWith = (...sinks: unknown[]) => {
        useSimulationConfigStore.setState((state) => ({
          projectionFrame: null,
          forceSpecs: state.forceSpecs.map((entry) => (entry.id === spec.id ? { ...entry, enabled: true, params: { ...entry.params, sinks } } : entry)) as typeof state.forceSpecs,
        }));
        const controls = makeControls();
        fitCameraToGraph(controls, { force: true });
        return controls.dollyTo.mock.calls[0]![0] as number;
      };
      const group = groupSinkDescriptorId(2, "imported-vault:note");
      try {
        const plain = distanceWith();
        expect(distanceWith(sinkAt("sink:mine", 5000))).toBeCloseTo(plain, 6);
        expect(distanceWith(sinkAt(group, 2000))).toBeGreaterThan(plain * 1.3);
      } finally {
        useSimulationConfigStore.setState((state) => ({
          forceSpecs: state.forceSpecs.map((entry) => (entry.id === spec.id ? spec : entry)),
        }));
      }
    });

    it("reads the extent along the camera's own axes", () => {
      seed([
        ["top", 0, 800, 0],
        ["bottom", 0, -800, 0],
        ["near", 0, 0, 300],
        ["far", 0, 0, -300],
      ]);
      const controls = makeControls();
      // Looking straight down: the 1600 of height is now depth, and the
      // graph shows 600 across the screen's height.
      controls.camera.quaternion.setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);

      fitCameraToGraph(controls, { force: true });

      expect(controls.dollyTo.mock.calls[0][0]).toBeCloseTo(300 / (FIT_FILL * tanHalfFov(controls)), 6);
    });

    it("leaves out a node flung far from the body, as it always has (H2)", () => {
      const body = ring(24, 500);
      seed(body);
      const plain = makeControls();
      fitCameraToGraph(plain, { force: true });

      seed([...body, ["flung", 9000, 0, 0]]);
      const controls = makeControls();
      fitCameraToGraph(controls, { force: true });

      // 25 nodes: the centroid shifts by 9000 / 25, and the frame is still
      // the ring's, not one that reaches 9000 out.
      const distance = controls.dollyTo.mock.calls[0][0] as number;
      expect(distance).toBeCloseTo(plain.dollyTo.mock.calls[0][0] as number, 6);
      expect(distance).toBeCloseTo(500 / (FIT_FILL * tanHalfFov(controls)), 0);
    });

    it("centres the extent, so a graph that reaches farther on one side of its centroid is not framed for that reach twice", () => {
      // 20 nodes at x = 0 and 5 at x = 400: the centroid is at 80, the
      // extent's middle at 200.
      seed([
        ...Array.from({ length: 20 }, (_, index): [string, number, number, number] => [`a${index}`, 0, 0, 0]),
        ...Array.from({ length: 5 }, (_, index): [string, number, number, number] => [`b${index}`, 400, 0, 0]),
      ]);
      const controls = makeControls();

      fitCameraToGraph(controls, { force: true });

      expect(controls.moveTo).toHaveBeenCalledWith(80, 0, 0, true);
      // Half the extent (200), not the farther side's reach (320).
      expect(controls.dollyTo.mock.calls[0][0]).toBeCloseTo(200 / (FIT_FILL * tanHalfFov(controls)), 6);
      // The camera shifts right by the 120 between the two middles.
      const [offsetX, offsetY] = controls.setFocalOffset.mock.calls[0] as number[];
      expect(offsetX).toBeCloseTo(120, 6);
      expect(offsetY).toBeCloseTo(0, 6);
    });

    it("stands farther back in the perspective lens for a node nearer the camera", () => {
      // The top and the bottom are both 600 nearer the camera than the centre.
      seed([
        ["top", 0, 800, 600],
        ["bottom", 0, -800, 600],
        ["back", 0, 0, -600],
      ]);
      const flat = makeControls();
      fitCameraToGraph(flat, { force: true });
      const flatDistance = flat.dollyTo.mock.calls[0][0] as number;
      expect(flatDistance).toBeCloseTo(800 / (FIT_FILL * tanHalfFov(flat)), 6);

      useSimulationConfigStore.setState({ cameraProjection: "perspective" });
      const deep = makeControls();
      fitCameraToGraph(deep, { force: true });

      // The lens spreads them by their own depth: 600 farther back shows them the same size.
      expect(deep.dollyTo.mock.calls[0][0]).toBeCloseTo(flatDistance + 600, 3);
    });

    it("stands back as far as a big graph needs, within the zoom-out limit", () => {
      // The Tree layout of a 35,571-node monorepo reaches about 26,600 from its centre: framing it
      // takes some 90,000, and a fixed ceiling of 50,000 left its outer branches off screen.
      seed(ring(40, 30_000));
      const controls = Object.assign(makeControls(), { maxDistance: 1_000_000 });
      controls.camera.fov = 35;
      controls.camera.aspect = 1.6;

      fitCameraToGraph(controls, { force: true });

      const distance = controls.dollyTo.mock.calls[0][0] as number;
      expect(distance).toBeGreaterThan(50_000);
      // The whole ring is on screen.
      expect(30_000 / (distance * tanHalfFov(controls))).toBeLessThanOrEqual(1);
    });

    it("lands inside the zoom-out limit, where the padded sphere asked for more than the limit allows", () => {
      // The Graphify sample in Tree, as measured: 95th-percentile radius 901,
      // a zoom-out limit of 4941 (6 times the render radius), a 35 degree
      // lens, the chrome of a 1280 by 800 Scene.
      seed(ring(40, 901));
      useSceneObstructionsStore.setState({
        obstructions: {
          width: 1280,
          height: 800,
          top: 181,
          bottom: 608,
          rightDock: null,
          cards: [
            { x: 16, y: 16, width: 243, height: 157 },
            { x: 555, y: 16, width: 709, height: 44 },
            { x: 1172, y: 68, width: 92, height: 92 },
            { x: 16, y: 632, width: 1248, height: 40 },
            { x: 236, y: 680, width: 765, height: 104 },
          ],
        },
      });
      const controls = Object.assign(makeControls(), { maxDistance: 4941 });
      controls.camera.fov = 35;
      controls.camera.aspect = 1.6;

      fitCameraToGraph(controls, { force: true });

      // The padded sphere in the band the rows leave asked for
      // 901 * 1.3 / sin(17.5 deg) * 800 / 427 = 7298, and got the limit.
      const distance = controls.dollyTo.mock.calls[0][0] as number;
      expect(distance).toBeLessThan(4941);
      // The ring fills the 572 px between the toolbar and the timeline band, less the margin.
      const shownHeight = (2 * 901 * 800) / (2 * distance * tanHalfFov(controls));
      expect(shownHeight).toBeCloseTo(572 * FIT_FILL, 0);
      useSceneObstructionsStore.setState({ obstructions: null });
    });
  });

  describe("frames for the pose the camera will rest at (#206)", () => {
    /** A flat layout, 1600 tall and 200 deep: face on it shows 1600, from above 200. */
    const seedFlatLayout = () =>
      useSimulationStore.setState({
        nodeLookup: new Map([
          ["top", { id: "top", label: "top", x: 0, y: 800, z: 0 }],
          ["bottom", { id: "bottom", label: "bottom", x: 0, y: -800, z: 0 }],
          ["near", { id: "near", label: "near", x: 0, y: 0, z: 100 }],
          ["far", { id: "far", label: "far", x: 0, y: 0, z: -100 }],
        ]),
        simulationLayout: null,
      });
    const realControls = () => {
      const controls = new RealCameraControls(new PerspectiveCamera(35, 1.6, 0.1, 1e7));
      controls.setLookAt(0, 0, 1000, 0, 0, 0, false);
      controls.update(0);
      return controls;
    };
    const fitDistance = (controls: RealCameraControls) => {
      const dollyTo = vi.spyOn(controls, "dollyTo");
      fitCameraToGraph(controls, { force: true });
      return dollyTo.mock.calls[0][0];
    };

    it("a Fit asked for while the camera is turning reads the extent from where the turn ends", () => {
      seedFlatLayout();
      const resting = realControls();
      const faceOn = fitDistance(resting);

      // Looking almost straight down, with a turn back to face on under way
      // (a view cube click): the camera itself still looks down.
      const turning = realControls();
      turning.rotateTo(0, 0.01, false);
      turning.update(0);
      turning.rotateTo(0, Math.PI / 2, true);
      expect(turning.polarAngle).toBeLessThan(0.1);

      expect(fitDistance(turning)).toBeCloseTo(faceOn, 3);

      // From above, at rest, the same layout shows 200 across and gets the
      // smallest frame there is (the floor's 150 each way, against 800).
      const above = realControls();
      above.rotateTo(0, 0.01, false);
      above.update(0);
      expect(faceOn / fitDistance(above)).toBeCloseTo(800 / FRAMING_RADIUS_FLOOR, 1);
    });
  });

  describe("keeping a graph that has just arrived in view (#206)", () => {
    const useControls = (controls: ReturnType<typeof makeControls>) =>
      useCameraControlsStore.setState({ cameraControls: asStoreControls(controls), cameraMode: "manual" });
    const spread = (half: number) =>
      useSimulationStore.setState({
        nodeLookup: new Map([
          ["a", { id: "a", label: "A", x: -half, y: 0, z: 0 }],
          ["b", { id: "b", label: "B", x: half, y: 0, z: 0 }],
        ]),
        simulationLayout: null,
      });

    it("first gives the camera Fit's own frame as a cut, in manual mode too", () => {
      const controls = makeControls();
      useControls(controls);
      const fit = makeControls();
      fitCameraToGraph(fit, { force: true });

      const frame = keepGraphInView(null);

      expect(controls.moveTo).toHaveBeenCalledWith(0, 0, 0, false);
      expect(controls.dollyTo).toHaveBeenCalledWith(fit.dollyTo.mock.calls[0][0], false);
      expect(controls.setFocalOffset).toHaveBeenCalledWith(0, 0, 0, false);
      expect(frame?.distance).toBe(fit.dollyTo.mock.calls[0][0]);
    });

    it("does not touch the camera again while the graph is where the frame has it", () => {
      const controls = makeControls();
      useControls(controls);

      let shown = keepGraphInView(null);
      for (let poll = 0; poll < 25; poll += 1) shown = keepGraphInView(shown);

      // One cut. 25 more would each fire camera-controls' `update`.
      expect(controls.moveTo).toHaveBeenCalledTimes(1);
      expect(controls.dollyTo).toHaveBeenCalledTimes(1);
    });

    it("does not retake a frame the zoom-out limit caps: the same capped frame is the same frame", () => {
      // Two nodes 100 apart: the floor decides, and asks for more than the limit allows.
      spread(50);
      const controls = Object.assign(makeControls(), { maxDistance: 300 });
      useControls(controls);

      let shown = keepGraphInView(null);
      expect(controls.dollyTo).toHaveBeenCalledWith(300, false);
      for (let poll = 0; poll < 25; poll += 1) shown = keepGraphInView(shown);

      expect(controls.dollyTo).toHaveBeenCalledTimes(1);
    });

    it("takes the farther frame once a limit that was still the empty Scene's has grown", () => {
      spread(600);
      const controls = Object.assign(makeControls(), { maxDistance: 400 });
      useControls(controls);
      const shown = keepGraphInView(null);
      expect(shown?.distance).toBe(400);

      controls.maxDistance = 100_000;
      const next = keepGraphInView(shown);

      expect(next?.distance).toBeGreaterThan(400);
      // Far more than the frame's margin: a cut, not an ease out of a close-up.
      expect(controls.dollyTo).toHaveBeenLastCalledWith(next?.distance, false);
    });

    it("when asked to wait, holds a frame the limit would cut short while the limit is not yet the graph's", () => {
      // 1200 across: its own limit is 6 * 600. The controls still carry the empty Scene's 400.
      spread(600);
      const controls = Object.assign(makeControls(), { maxDistance: 400 });
      useControls(controls);

      expect(keepGraphInView(null, { waitForLimit: true })).toBeNull();
      expect(controls.moveTo).not.toHaveBeenCalled();

      // The limit catches up: the first frame is the real one, a cut, with no close-up before it.
      controls.maxDistance = 3600;
      const frame = keepGraphInView(null, { waitForLimit: true });
      expect(frame?.distance).toBeGreaterThan(400);
      expect(controls.dollyTo).toHaveBeenCalledTimes(1);
      expect(controls.dollyTo).toHaveBeenCalledWith(frame?.distance, false);
    });

    it("does not wait on a limit that is the graph's own: a lone node's frame is capped for good", () => {
      useSimulationStore.setState({
        nodeLookup: new Map([["solo", { id: "solo", label: "Solo", x: 0, y: 0, z: 0 }]]),
        simulationLayout: null,
      });
      const controls = Object.assign(makeControls(), { maxDistance: 350 });
      useControls(controls);

      const frame = keepGraphInView(null, { waitForLimit: true });

      expect(frame?.distance).toBe(350);
      expect(controls.dollyTo).toHaveBeenCalledWith(350, false);
    });

    it("follows a layout that spreads, easing, and ignores a change too small to see", () => {
      spread(600);
      const controls = makeControls();
      useControls(controls);
      const first = keepGraphInView(null);

      // Half a percent wider: the frame it has still holds it.
      spread(603);
      expect(keepGraphInView(first)).toBe(first);
      expect(controls.dollyTo).toHaveBeenCalledTimes(1);

      // A tenth wider: still inside the margin the frame left, so it is eased out to, not cut.
      spread(660);
      const second = keepGraphInView(first);
      expect(second?.distance).toBeCloseTo((first?.distance ?? 0) * 1.1, 6);
      expect(controls.dollyTo).toHaveBeenLastCalledWith(second?.distance, true);
      expect(controls.moveTo).toHaveBeenLastCalledWith(0, 0, 0, true);
    });

    it("cuts again when the graph has outgrown the frame it has, so none of it is out of view while an ease catches up", () => {
      spread(600);
      const controls = makeControls();
      useControls(controls);
      const first = keepGraphInView(null);

      // Nodes flying to their Real places: half as wide again within one poll, past the free area's edge.
      spread(900);
      const second = keepGraphInView(first);

      expect(second?.distance).toBeCloseTo((first?.distance ?? 0) * 1.5, 6);
      expect(controls.dollyTo).toHaveBeenLastCalledWith(second?.distance, false);
    });

    it("follows the graph's centre when it drifts", () => {
      const controls = makeControls();
      useControls(controls);
      const first = keepGraphInView(null);

      useSimulationStore.setState({
        nodeLookup: new Map([
          ["a", { id: "a", label: "A", x: 200, y: 0, z: 0 }],
          ["b", { id: "b", label: "B", x: 400, y: 0, z: 0 }],
        ]),
      });
      keepGraphInView(first);

      expect(controls.moveTo).toHaveBeenLastCalledWith(300, 0, 0, true);
    });

    it("retakes the frame when the free area changes (a drawer opens over the Scene)", () => {
      const controls = makeControls();
      useControls(controls);
      const first = keepGraphInView(null);

      useSceneObstructionsStore.setState({
        obstructions: {
          width: 1000,
          height: 1000,
          top: 0,
          bottom: 1000,
          rightDock: null,
          cards: [{ x: 0, y: 0, width: 500, height: 1000 }],
        },
      });
      const second = keepGraphInView(first);

      // Half the width is left: twice as far, and shifted into the free half.
      expect(second?.distance).toBeCloseTo((first?.distance ?? 0) * 2, 6);
      expect(second?.focalOffset.x).toBeLessThan(0);
      expect(controls.dollyTo).toHaveBeenLastCalledWith(second?.distance, false);
      useSceneObstructionsStore.setState({ obstructions: null });
    });

    it("keeps what it has with no camera or nothing in the Scene, and moves nothing", () => {
      expect(keepGraphInView(null)).toBeNull();

      const controls = makeControls();
      useControls(controls);
      useSimulationStore.setState({ nodeLookup: new Map(), simulationLayout: null });
      expect(keepGraphInView(null)).toBeNull();
      expect(controls.moveTo).not.toHaveBeenCalled();
    });

    describe("leaves the request that asks for it in place", () => {
      const dispatched: AllIntents[] = [];

      beforeEach(() => {
        vi.useFakeTimers();
        dispatched.length = 0;
        useSimulationConfigStore.setState({ isDragActive: false, simulationInProgress: false });
        __resetFrameOwnershipForTest();
        useInteractionHubStore.getState().registry.clear();
        useInteractionHubStore.getState().registerHandler("probe", {
          canHandle: () => true,
          handle: (intent) => {
            dispatched.push(intent);
            return false;
          },
        });
      });

      afterEach(() => {
        vi.runOnlyPendingTimers();
        vi.useRealTimers();
        useInteractionHubStore.getState().registry.clear();
        __resetFrameOwnershipForTest();
      });

      it("does not cancel a pending frame request, as an explicit Fit does", () => {
        const controls = makeControls();
        useControls(controls);
        claimFrameRequest(["a", "b"]);

        keepGraphInView(null);
        vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS * 4);

        expect(dispatched).toHaveLength(1);
      });
    });
  });

  describe("whose camera it is (#206)", () => {
    /** A drag on the canvas that moved the camera: camera-controls fires `control` as the pointer moves. */
    const drag = (controls: ReturnType<typeof makeControls>) => {
      controls.dispatch("controlstart");
      controls.dispatch("control");
      controls.dispatch("controlend");
    };

    it("is the app's after a Fit, the person's once they orbit, pan or zoom, and the app's again after the next Fit", () => {
      const controls = makeControls();
      trackGestures(controls);

      fitCameraToGraph(controls, { force: true });
      expect(personMovedCameraSinceFit()).toBe(false);

      drag(controls);
      expect(personMovedCameraSinceFit()).toBe(true);

      fitCameraToGraph(controls, { force: true });
      expect(personMovedCameraSinceFit()).toBe(false);

      // A wheel zoom counts as well.
      controls.dispatch("control");
      expect(personMovedCameraSinceFit()).toBe(true);
    });

    it("stays the app's after a click on the canvas: a press and release that moved nothing", () => {
      const controls = makeControls();
      trackGestures(controls);
      fitCameraToGraph(controls, { force: true });

      // Selecting a node is this: camera-controls opens and closes a gesture, the camera stays.
      controls.dispatch("controlstart");
      controls.dispatch("controlend");

      expect(personMovedCameraSinceFit()).toBe(false);
    });

    it("stays the person's when a fit was skipped", () => {
      const controls = makeControls();
      trackGestures(controls);
      fitCameraToGraph(controls, { force: true });
      drag(controls);

      useCameraControlsStore.setState({ cameraMode: "manual" });
      expect(fitCameraToGraph(controls)).toBe(false);

      expect(personMovedCameraSinceFit()).toBe(true);
    });

    it("is the app's again once the arrival's follow has framed the graph", () => {
      const controls = makeControls();
      trackGestures(controls);
      useCameraControlsStore.setState({ cameraControls: asStoreControls(controls) });
      fitCameraToGraph(controls, { force: true });
      drag(controls);

      keepGraphInView(null);

      expect(personMovedCameraSinceFit()).toBe(false);
    });
  });

  describe("clears orbitTarget on an actual fit (fix round 3 minor)", () => {
    it("clears a 'region' orbit target left over from a prior auto-frame", () => {
      const controls = makeControls();
      useCameraControlsStore.setState({
        orbitTarget: { kind: "region", nodeId: null, position: { x: 0, y: 0, z: 0 }, radius: 40 },
      });

      fitCameraToGraph(controls);

      expect(useCameraControlsStore.getState().orbitTarget).toBeNull();
    });

    it("clears a 'node' orbit target too — Fit is a whole-graph intent regardless of what was focused before", () => {
      const controls = makeControls();
      useCameraControlsStore.setState({
        orbitTarget: { kind: "node", nodeId: "n1", position: { x: 0, y: 0, z: 0 } },
      });

      fitCameraToGraph(controls);

      expect(useCameraControlsStore.getState().orbitTarget).toBeNull();
    });

    it("does NOT clear orbitTarget when the fit is skipped (manual mode, non-forced)", () => {
      const controls = makeControls();
      useCameraControlsStore.setState({
        cameraMode: "manual",
        orbitTarget: { kind: "region", nodeId: null, position: { x: 0, y: 0, z: 0 }, radius: 40 },
      });

      fitCameraToGraph(controls);

      expect(useCameraControlsStore.getState().orbitTarget).not.toBeNull();
    });

    it("clears orbitTarget only once the deferred forced fit actually runs, not at request time", () => {
      const controls = makeControls();
      trackGestures(controls);
      useCameraControlsStore.setState({
        orbitTarget: { kind: "region", nodeId: null, position: { x: 0, y: 0, z: 0 }, radius: 40 },
      });

      controls.dispatch("controlstart");
      fitCameraToGraph(controls, { force: true });
      expect(useCameraControlsStore.getState().orbitTarget).not.toBeNull();

      controls.dispatch("controlend");
      expect(useCameraControlsStore.getState().orbitTarget).toBeNull();
    });
  });
});
