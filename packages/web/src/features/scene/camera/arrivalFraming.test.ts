import type CameraControls from "camera-controls";
import { PerspectiveCamera } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EMPTY_SCENE_WINDOW_MS, frameArrival, watchEmptyScene, type Arrival } from "./arrivalFraming";
import { fitCameraToGraph } from "./fitCameraToGraph";
import {
  FRAME_SETTLE_DEBOUNCE_MS,
  MAX_POSITION_POLL_ATTEMPTS,
  POSITION_POLL_INTERVAL_MS,
} from "./frameNodeSetWhenReady";
import { __resetFrameOwnershipForTest } from "./resultFraming";
import { attachUserGestureTrackingToStore } from "./userGestureTracking";
import { LIMIT_WAIT_FRAMES, noteZoomLimitApplied } from "./zoomLimitFrames";

import type { AllIntents } from "@/features/interaction/intents";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import { useSimulationConfigStore } from "@/shared/store/simulationConfigStore";
import type { CameraControlsImpl } from "@/shared/types/cameraControls";

/** The camera's controls: the three calls a Fit makes, and real listeners for the REAL gesture tracker. */
const makeControls = () => {
  const listeners = new Map<string, Set<() => void>>();
  const controls = {
    camera: new PerspectiveCamera(35, 1.6),
    moveTo: vi.fn(),
    dollyTo: vi.fn(),
    setFocalOffset: vi.fn(),
    addEventListener: (type: string, listener: () => void) => {
      (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(listener);
    },
    removeEventListener: (type: string, listener: () => void) => {
      listeners.get(type)?.delete(listener);
    },
    dispatch: (type: string) => {
      for (const listener of Array.from(listeners.get(type) ?? [])) listener();
    },
  };
  return controls as typeof controls & CameraControls;
};

/** Nodes in the Scene, spread on a line so each has a place of its own. */
const seedScene = (ids: string[]) =>
  useSimulationStore.setState({
    nodeLookup: new Map(ids.map((id, index) => [id, { id, label: id, x: index * 300, y: 0, z: 0 }])),
    simulationLayout: null,
  });

/** A first import: a Dataset's load, new to the Scene, into an empty Scene. */
const FIRST_IMPORT: Arrival = { datasetLoad: true, intoEmptyScene: true, fresh: true };
/** A Dataset's load into a Scene that already holds nodes. */
const SECOND_IMPORT: Arrival = { datasetLoad: true, intoEmptyScene: false, fresh: true };

describe("frameArrival (#206: an imported graph stays in view)", () => {
  const dispatched: AllIntents[] = [];
  let controls: ReturnType<typeof makeControls>;
  let detach: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    dispatched.length = 0;
    __resetFrameOwnershipForTest();
    controls = makeControls();
    detach = attachUserGestureTrackingToStore(controls);
    useCameraControlsStore.setState({
      cameraControls: controls as unknown as CameraControlsImpl,
      cameraControlsRef: null,
      cameraControlsActive: false,
      cameraControlsEnabled: true,
      isUserGestureActive: false,
      followingArrival: false,
      cameraMode: "manual",
      orbitTarget: null,
    });
    useSimulationConfigStore.setState({ isDragActive: false, simulationInProgress: false });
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
    detach();
    __resetFrameOwnershipForTest();
    useInteractionHubStore.getState().registry.clear();
    useCameraControlsStore.setState({ cameraControls: null });
    useSimulationStore.setState({ nodeLookup: new Map(), simulationLayout: null });
  });

  /** One real orbit by the person: a drag that moves the camera. */
  const orbit = () => {
    controls.dispatch("controlstart");
    controls.dispatch("control");
    controls.dispatch("controlend");
  };
  const cuts = () => controls.moveTo.mock.calls.filter((call) => call[3] === false).length;
  const isFollowing = () => useCameraControlsStore.getState().followingArrival;

  describe("into an empty Scene", () => {
    it("is looked at once while its layout settles, as a cut, and is not moved again when the layout stood still", () => {
      seedScene(["a", "b", "c"]);
      useSimulationConfigStore.setState({ simulationInProgress: true });

      frameArrival(["a", "b", "c"], FIRST_IMPORT);

      // At once, not after the settling wait: the camera never shows the
      // graph from the pose it had over the empty Scene.
      expect(controls.moveTo).toHaveBeenCalledTimes(1);
      expect(controls.moveTo).toHaveBeenLastCalledWith(300, 0, 0, false);

      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 8);
      useSimulationConfigStore.setState({ simulationInProgress: false });
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS + FRAME_SETTLE_DEBOUNCE_MS);

      // A Tree or a Real places layout: the frame it got at once is the settled one.
      expect(controls.moveTo).toHaveBeenCalledTimes(1);
      // Fit's frame of the graph, not a frame of the result's nodes.
      expect(dispatched).toHaveLength(0);
      expect(useCameraControlsStore.getState().orbitTarget).toBeNull();
    });

    it("follows a layout that spreads while it settles, easing, and ends on where it settled", () => {
      seedScene(["a", "b", "c"]);
      useSimulationConfigStore.setState({ simulationInProgress: true });
      frameArrival(["a", "b", "c"], { ...FIRST_IMPORT, datasetLoad: false });
      const firstDistance = controls.dollyTo.mock.calls[0][0] as number;

      // A Force layout unfolds: a tenth wider at the next poll, a fifth when it settles.
      const spreadTo = (step: number) =>
        useSimulationStore.setState({
          nodeLookup: new Map(["a", "b", "c"].map((id, index) => [id, { id, label: id, x: index * step, y: 0, z: 0 }])),
        });
      spreadTo(330);
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS);
      expect(controls.moveTo).toHaveBeenLastCalledWith(330, 0, 0, true);
      expect(controls.dollyTo.mock.calls.at(-1)?.[0]).toBeCloseTo(firstDistance * 1.1, 6);

      spreadTo(360);
      useSimulationConfigStore.setState({ simulationInProgress: false });
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS + FRAME_SETTLE_DEBOUNCE_MS);

      expect(controls.moveTo).toHaveBeenLastCalledWith(360, 0, 0, true);
      expect(controls.dollyTo.mock.calls.at(-1)?.[0]).toBeCloseTo(firstDistance * 1.2, 6);
      // One cut, the first; everything after it eased.
      expect(cuts()).toBe(1);
    });

    it("cuts once for a one-node result the zoom-out limit caps, and leaves the camera alone for the rest of the wait", () => {
      // `find Marie Curie`: one node, a Scene whose limit (400) is under what Fit asks for.
      seedScene(["solo"]);
      Object.assign(controls, { maxDistance: 400 });
      useSimulationConfigStore.setState({ simulationInProgress: true });

      frameArrival(["solo"], { ...FIRST_IMPORT, datasetLoad: false });
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * (MAX_POSITION_POLL_ATTEMPTS + 5) + FRAME_SETTLE_DEBOUNCE_MS);

      // Before the fix: 25 cuts, one per poll, each holding interaction off for 140 ms.
      expect(controls.moveTo).toHaveBeenCalledTimes(1);
      expect(controls.dollyTo).toHaveBeenCalledTimes(1);
      expect(controls.dollyTo).toHaveBeenCalledWith(400, false);
    });

    it("does not cut to a close-up while the zoom-out limit is still the empty Scene's: it waits a poll for the limit", () => {
      // 600 across, so the graph's own limit is 6 * 300; the controls still say 400.
      seedScene(["a", "b", "c"]);
      Object.assign(controls, { maxDistance: 400 });
      useSimulationConfigStore.setState({ simulationInProgress: true });

      frameArrival(["a", "b", "c"], FIRST_IMPORT);
      expect(controls.moveTo).not.toHaveBeenCalled();

      // `useCameraConstraints` catches up within its 100 ms refresh.
      Object.assign(controls, { maxDistance: 1800 });
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS);

      expect(controls.moveTo).toHaveBeenCalledTimes(1);
      expect(controls.moveTo).toHaveBeenLastCalledWith(300, 0, 0, false);
      expect(controls.dollyTo.mock.calls[0][0]).toBeGreaterThan(400);
    });

    it("stops waiting for a limit that never grows, and takes the capped frame", () => {
      seedScene(["a", "b", "c"]);
      Object.assign(controls, { maxDistance: 400 });
      useSimulationConfigStore.setState({ simulationInProgress: true });

      frameArrival(["a", "b", "c"], FIRST_IMPORT);
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS);
      expect(controls.moveTo).not.toHaveBeenCalled();

      // The limit had its frames to catch up, and is still 400.
      for (let frame = 0; frame < LIMIT_WAIT_FRAMES; frame += 1) noteZoomLimitApplied();
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS);
      expect(controls.dollyTo).toHaveBeenCalledTimes(1);
      expect(controls.dollyTo).toHaveBeenCalledWith(400, false);
    });

    // A 35,571-node import: the read and the ingest hold the main thread in 200 to 400 ms
    // stretches, the polls keep firing between them, and no frame renders to refresh the
    // limit. Counting polls, the wait ran out with the limit still the empty Scene's: the
    // camera cut to 400 inside the graph, then out to 81,000 a second later.
    it("keeps waiting while no frame has refreshed the limit, however many polls go by", () => {
      seedScene(["a", "b", "c"]);
      Object.assign(controls, { maxDistance: 400 });
      useSimulationConfigStore.setState({ simulationInProgress: true });

      frameArrival(["a", "b", "c"], FIRST_IMPORT);
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 12);
      expect(controls.moveTo).not.toHaveBeenCalled();

      // A frame renders at last, and the limit is the graph's.
      Object.assign(controls, { maxDistance: 1800 });
      noteZoomLimitApplied();
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS);
      expect(controls.dollyTo).toHaveBeenCalledTimes(1);
      expect(controls.dollyTo.mock.calls[0][0]).toBeGreaterThan(400);
    });

    it("takes the settled frame whatever the limit, when the layout was still from the start", () => {
      seedScene(["a", "b", "c"]);
      Object.assign(controls, { maxDistance: 400 });

      frameArrival(["a", "b", "c"], FIRST_IMPORT);
      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);

      expect(controls.dollyTo).toHaveBeenCalledWith(400, false);
    });

    it("says the camera is following for as long as the request lives, so its moves do not hold interaction off", () => {
      seedScene(["a", "b"]);
      useSimulationConfigStore.setState({ simulationInProgress: true });

      frameArrival(["a", "b"], FIRST_IMPORT);
      expect(isFollowing()).toBe(true);
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 5);
      expect(isFollowing()).toBe(true);

      useSimulationConfigStore.setState({ simulationInProgress: false });
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS + FRAME_SETTLE_DEBOUNCE_MS);
      expect(isFollowing()).toBe(false);
    });

    it("stops following when it is cancelled, and when a gesture drops it", () => {
      seedScene(["a", "b"]);
      useSimulationConfigStore.setState({ simulationInProgress: true });

      const cancel = frameArrival(["a", "b"], FIRST_IMPORT);
      cancel?.();
      expect(isFollowing()).toBe(false);

      frameArrival(["a", "b"], FIRST_IMPORT);
      expect(isFollowing()).toBe(true);
      orbit();
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS);
      expect(isFollowing()).toBe(false);
    });

    it("keeps following when a newer arrival replaces an older one", () => {
      seedScene(["a", "b"]);
      useSimulationConfigStore.setState({ simulationInProgress: true });

      frameArrival(["a"], FIRST_IMPORT);
      frameArrival(["a", "b"], FIRST_IMPORT);

      // The older request ended (the newer claim cancelled it), and must not clear the newer one's flag.
      expect(isFollowing()).toBe(true);
    });

    it("is framed even when the person moved the camera over the empty Scene", () => {
      orbit();
      seedScene(["a", "b"]);

      frameArrival(["a", "b"], FIRST_IMPORT);
      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);

      expect(controls.moveTo).toHaveBeenCalledTimes(1);
    });

    it("leaves the camera to the person once they move it after the first look", () => {
      seedScene(["a", "b"]);
      useSimulationConfigStore.setState({ simulationInProgress: true });
      frameArrival(["a", "b"], FIRST_IMPORT);
      expect(controls.moveTo).toHaveBeenCalledTimes(1);

      orbit();
      useSimulationStore.setState({
        nodeLookup: new Map(["a", "b"].map((id, index) => [id, { id, label: id, x: index * 2000, y: 0, z: 0 }])),
      });
      useSimulationConfigStore.setState({ simulationInProgress: false });
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 40);

      expect(controls.moveTo).toHaveBeenCalledTimes(1);
    });

    describe("a result that comes back (a Dataset read again in place, a line switched off and on)", () => {
      const READ_AGAIN: Arrival = { datasetLoad: true, intoEmptyScene: true, fresh: false };

      beforeEach(() => {
        seedScene(["a", "b", "c"]);
        fitCameraToGraph(controls, { force: true });
        controls.moveTo.mockClear();
      });

      it("leaves a camera the person has moved where it is", () => {
        orbit();
        useSimulationConfigStore.setState({ simulationInProgress: true });

        const cancel = frameArrival(["a", "b", "c"], READ_AGAIN);
        vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 40);

        expect(cancel).toBeNull();
        expect(controls.moveTo).not.toHaveBeenCalled();
        expect(dispatched).toHaveLength(0);
      });

      it("frames the graph again when the camera is still where the Fit left it", () => {
        frameArrival(["a", "b", "c"], READ_AGAIN);
        vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);

        expect(controls.moveTo).toHaveBeenCalledTimes(1);
        expect(dispatched).toHaveLength(0);
      });

      it("frames its own nodes, eased, for a query that is not a Dataset load", () => {
        orbit();

        frameArrival(["a", "b", "c"], { ...READ_AGAIN, datasetLoad: false });
        vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);

        expect(controls.moveTo).not.toHaveBeenCalled();
        expect(dispatched).toHaveLength(1);
      });
    });
  });

  describe("a result that is every node of a Scene that was not empty", () => {
    it("is not cut to: an expand of the only node on screen gets the eased frame of its nodes after the wait", () => {
      // `find` put one node on screen and the person zoomed in on it.
      seedScene(["seed"]);
      fitCameraToGraph(controls, { force: true });
      controls.moveTo.mockClear();
      orbit();

      // The expand's record lists the seed and its neighbours: every node there is.
      seedScene(["seed", "n1", "n2", "n3"]);
      useSimulationConfigStore.setState({ simulationInProgress: true });
      frameArrival(["seed", "n1", "n2", "n3"], { datasetLoad: false, intoEmptyScene: false, fresh: true });

      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 5);
      expect(controls.moveTo).not.toHaveBeenCalled();
      expect(dispatched).toHaveLength(0);
      expect(isFollowing()).toBe(false);

      useSimulationConfigStore.setState({ simulationInProgress: false });
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS + FRAME_SETTLE_DEBOUNCE_MS);
      expect(controls.moveTo).not.toHaveBeenCalled();
      expect(dispatched).toHaveLength(1);
      expect(dispatched[0]).toMatchObject({
        type: "cameraFocus",
        target: { type: "nodes", ids: ["seed", "n1", "n2", "n3"] },
      });
    });
  });

  describe("a Dataset that loads into a Scene that already holds something", () => {
    beforeEach(() => {
      // The first Dataset is in, framed by a Fit.
      seedScene(["a", "b", "c", "d"]);
      fitCameraToGraph(controls, { force: true });
      controls.moveTo.mockClear();
    });

    it("does not take the camera from a person who has moved it", () => {
      orbit();

      const cancel = frameArrival(["c", "d"], SECOND_IMPORT);
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 40);

      expect(cancel).toBeNull();
      expect(controls.moveTo).not.toHaveBeenCalled();
      expect(dispatched).toHaveLength(0);
    });

    it("frames its nodes when the person only clicked on the canvas (a selection is not a camera move)", () => {
      controls.dispatch("controlstart");
      controls.dispatch("controlend");

      frameArrival(["c", "d"], SECOND_IMPORT);
      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);

      expect(dispatched).toHaveLength(1);
    });

    it("frames its nodes when the camera is still where the Fit left it", () => {
      frameArrival(["c", "d"], SECOND_IMPORT);
      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);

      expect(dispatched).toHaveLength(1);
      expect(dispatched[0]).toMatchObject({ type: "cameraFocus", target: { type: "nodes", ids: ["c", "d"] } });
    });

    it("frames its nodes again once the person has asked for a Fit since they moved the camera", () => {
      orbit();
      fitCameraToGraph(controls, { force: true });

      frameArrival(["c", "d"], SECOND_IMPORT);
      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);

      expect(dispatched).toHaveLength(1);
    });

    it("frames its nodes with Follow graph on, whatever the person did with the camera", () => {
      orbit();
      useCameraControlsStore.setState({ cameraMode: "nudge" });

      frameArrival(["c", "d"], SECOND_IMPORT);
      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);

      expect(dispatched).toHaveLength(1);
    });
  });

  it("frames any other result's own nodes, moved camera or not (#57)", () => {
    seedScene(["a", "b", "c", "d"]);
    fitCameraToGraph(controls, { force: true });
    controls.moveTo.mockClear();
    orbit();

    frameArrival(["c", "d"], { datasetLoad: false, intoEmptyScene: false, fresh: true });
    vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({ type: "cameraFocus", target: { type: "nodes", ids: ["c", "d"] } });
    expect(controls.moveTo).not.toHaveBeenCalled();
  });

  it("asks for nothing when there is nothing to frame", () => {
    expect(frameArrival([], FIRST_IMPORT)).toBeNull();
    vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS * 4);

    expect(controls.moveTo).not.toHaveBeenCalled();
    expect(dispatched).toHaveLength(0);
  });
});

describe("watchEmptyScene (#206: the Scene before the burst)", () => {
  let pending = false;
  let watch: ReturnType<typeof watchEmptyScene>;

  beforeEach(() => {
    vi.useFakeTimers();
    pending = false;
    useSimulationStore.setState({ nodeLookup: new Map(), simulationLayout: null });
    watch = watchEmptyScene(() => pending);
  });

  afterEach(() => {
    watch.stop();
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    useSimulationStore.setState({ nodeLookup: new Map(), simulationLayout: null });
  });

  it("says empty while the Scene holds nothing (the result's nodes have not reached it yet)", () => {
    expect(watch.take()).toBe(true);
  });

  it("says empty for a burst framed just after the Scene filled from empty, and only once", () => {
    seedScene(["a", "b"]);

    expect(watch.take()).toBe(true);
    expect(watch.take()).toBe(false);
  });

  it("says not empty when the Scene held nodes all along: an expand of the only node is not an arrival", () => {
    seedScene(["seed"]);
    watch.take();

    seedScene(["seed", "n1", "n2"]);

    expect(watch.take()).toBe(false);
  });

  it("forgets that the Scene filled once the window passes with no result waiting", () => {
    // The demo's bootstrap load fills the Scene and frames nothing ...
    seedScene(["a", "b"]);
    vi.advanceTimersByTime(EMPTY_SCENE_WINDOW_MS);

    // ... so a query a minute later is a result into a Scene that holds nodes.
    expect(watch.take()).toBe(false);
  });

  it("keeps the answer past the window for a burst that is still waiting to be framed", () => {
    seedScene(["a", "b"]);
    pending = true;
    vi.advanceTimersByTime(EMPTY_SCENE_WINDOW_MS * 4);

    expect(watch.take()).toBe(true);
  });

  it("says empty again after the Scene was emptied and refilled", () => {
    seedScene(["a"]);
    watch.take();
    useSimulationStore.setState({ nodeLookup: new Map() });
    seedScene(["b"]);

    expect(watch.take()).toBe(true);
  });

  it("stops watching", () => {
    watch.stop();
    seedScene(["a"]);
    // The fill went unseen, and the Scene now holds a node: not empty by either count.
    expect(watch.take()).toBe(false);
  });
});
