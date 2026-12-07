import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FRAME_SETTLE_DEBOUNCE_MS, POSITION_POLL_INTERVAL_MS } from "./frameNodeSetWhenReady";
import { FRAMING_RADIUS_FLOOR } from "./framingRadius";
import {
  __resetFrameOwnershipForTest,
  claimFrameRequest,
  frameResultNodeIdsWhenReady,
  hasPositionsForNearlyAllIds,
  isBlockFramingActive,
  withBlockFramingOwnership,
} from "./resultFraming";
import { attachUserGestureTrackingToStore } from "./userGestureTracking";

import { CameraFocusHandler } from "@/features/interaction/handlers/CameraFocusHandler";
import type { AllIntents } from "@/features/interaction/intents";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import { useSimulationConfigStore } from "@/shared/store/simulationConfigStore";

/** Mirrors `CameraProvider.tsx`'s real event shape, for driving the actual
 * signal path (dispatching real `controlstart`/`control`/`controlend`
 * events through `attachUserGestureTracking` into the real store) rather
 * than poking `isUserGestureActive` directly. */
class FakeCameraControlsEmitter {
  private listeners = new Map<string, Set<() => void>>();
  addEventListener(type: string, listener: () => void) {
    (this.listeners.get(type) ?? this.listeners.set(type, new Set()).get(type)!).add(listener);
  }
  removeEventListener(type: string, listener: () => void) {
    this.listeners.get(type)?.delete(listener);
  }
  dispatch(type: string) {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }
}

describe("hasPositionsForNearlyAllIds (fix round 1, finding 6: nearly-all, not just any)", () => {
  it("is false for an empty id list", () => {
    expect(hasPositionsForNearlyAllIds([], new Map())).toBe(false);
  });

  it("is false when none of the ids are in the lookup", () => {
    expect(hasPositionsForNearlyAllIds(["a"], new Map())).toBe(false);
  });

  it("is true once a lone id has finite coordinates", () => {
    const lookup = new Map([["a", { x: 1, y: 2, z: 3 }]]);
    expect(hasPositionsForNearlyAllIds(["a"], lookup)).toBe(true);
  });

  it("is false for a node whose coordinates are still undefined", () => {
    const lookup = new Map([["a", {}]]);
    expect(hasPositionsForNearlyAllIds(["a"], lookup)).toBe(false);
  });

  it("is false when only a small minority of a large id set has resolved (the old any-of-N bug)", () => {
    const ids = Array.from({ length: 20 }, (_, i) => `n${i}`);
    const lookup = new Map([["n0", { x: 0, y: 0, z: 0 }]]);
    expect(hasPositionsForNearlyAllIds(ids, lookup)).toBe(false);
  });

  it("is true once nearly all (>=90%) have resolved, tolerating a few stragglers", () => {
    const ids = Array.from({ length: 20 }, (_, i) => `n${i}`);
    const lookup = new Map(ids.slice(0, 18).map((id) => [id, { x: 0, y: 0, z: 0 }]));
    expect(hasPositionsForNearlyAllIds(ids, lookup)).toBe(true);
  });

  it("requires every id for a small set (rounds up)", () => {
    const lookup = new Map([["a", { x: 0, y: 0, z: 0 }]]);
    expect(hasPositionsForNearlyAllIds(["a", "b"], lookup)).toBe(false);
  });
});

describe("frameResultNodeIdsWhenReady (production wiring)", () => {
  const dispatched: AllIntents[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    useSimulationStore.setState({ nodeLookup: new Map() });
    useCameraControlsStore.setState({ isUserGestureActive: false });
    useSimulationConfigStore.setState({ isDragActive: false, simulationInProgress: false });
    dispatched.length = 0;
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
  });

  const seedPositions = (ids: string[]) =>
    useSimulationStore.setState({
      nodeLookup: new Map(ids.map((id) => [id, { id, label: id, x: 10, y: 0, z: 0 }])),
    });

  it("does nothing for an empty id list", () => {
    frameResultNodeIdsWhenReady([]);
    vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS * 5);
    expect(dispatched).toHaveLength(0);
  });

  it("dispatches a cameraFocus 'nodes' intent once the simulation store has positions for the ids", () => {
    seedPositions(["a", "b"]);

    frameResultNodeIdsWhenReady(["a", "b"]);
    vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({
      type: "cameraFocus",
      mode: "manual",
      target: { type: "nodes", ids: ["a", "b"] },
    });
  });

  it("cancelling stops the dispatch", () => {
    seedPositions(["a"]);

    const cancel = frameResultNodeIdsWhenReady(["a"]);
    cancel();
    vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS * 5);

    expect(dispatched).toHaveLength(0);
  });

  describe("camera-gesture / node-drag guard (fix round 1, finding 1)", () => {
    // "does not dispatch while the camera is actively being controlled" used
    // to live here as a direct `isUserGestureActive` poke; removed (fix
    // round 3 minor) now that "end to end: a REAL camera drag..." below
    // covers the identical scenario by dispatching real events instead.

    it("does not dispatch while a node is being dragged", () => {
      seedPositions(["a"]);
      useSimulationConfigStore.setState({ isDragActive: true });

      frameResultNodeIdsWhenReady(["a"]);
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 30);

      expect(dispatched).toHaveLength(0);
    });

    it("end to end: a REAL camera drag (dispatched controlstart/controlend events, not a poked flag) blocks then releases the frame", () => {
      // Fix round 2: drives the actual signal path — real event dispatch
      // through `attachUserGestureTracking`, wired to the real store exactly
      // as `CameraProvider.tsx` wires it — rather than setting
      // `isUserGestureActive` directly.
      const emitter = new FakeCameraControlsEmitter();
      const detach = attachUserGestureTrackingToStore(emitter);

      seedPositions(["a"]);
      emitter.dispatch("controlstart"); // user grabs the camera

      frameResultNodeIdsWhenReady(["a"]);
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 5);
      expect(dispatched).toHaveLength(0); // waited out, busy since claim

      emitter.dispatch("controlend"); // user lets go
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS);
      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);

      expect(dispatched).toHaveLength(1);
      detach();
    });

    it("end to end: a fresh REAL drag starting after the claim drops the frame permanently", () => {
      const emitter = new FakeCameraControlsEmitter();
      const detach = attachUserGestureTrackingToStore(emitter);

      // No positions yet — forces the poll loop to actually wait/retry so
      // there's a real window in which a gesture can start AFTER the claim
      // (rather than the fast synchronous path where the very first poll
      // both claims AND immediately schedules the settle).
      frameResultNodeIdsWhenReady(["a"]);
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS); // one tick: still not busy, not ready yet

      emitter.dispatch("controlstart"); // a REAL gesture begins AFTER the claim
      seedPositions(["a"]);
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS); // this tick observes busy=true → permanent drop

      emitter.dispatch("controlend"); // too late: already dropped
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 30);

      expect(dispatched).toHaveLength(0);
      detach();
    });

    it("end to end: a REAL drag that starts and ends inside the settle window drops the frame (fix round 4)", () => {
      // The settle-time live check reads isUserGestureActive === false again
      // by the time the debounce fires; only the gesture-generation latch
      // captured with the request can tell the user moved in between.
      const emitter = new FakeCameraControlsEmitter();
      const detach = attachUserGestureTrackingToStore(emitter);
      seedPositions(["a"]);

      frameResultNodeIdsWhenReady(["a"]); // ready now: settle timer scheduled
      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS / 2);
      emitter.dispatch("controlstart");
      emitter.dispatch("control");
      emitter.dispatch("controlend");
      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS * 4);

      expect(dispatched).toHaveLength(0);
      detach();
    });
  });

  describe("settle on simulation cooling (fix round 1, finding 6)", () => {
    it("waits for the simulation to stop being in progress before dispatching", () => {
      seedPositions(["a"]);
      useSimulationConfigStore.setState({ simulationInProgress: true });

      frameResultNodeIdsWhenReady(["a"]);
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 3);
      expect(dispatched).toHaveLength(0);

      useSimulationConfigStore.setState({ simulationInProgress: false });
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS);
      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);
      expect(dispatched).toHaveLength(1);
    });

    it("dispatches anyway once the bounded cap is hit, even if the simulation never settles", () => {
      seedPositions(["a"]);
      useSimulationConfigStore.setState({ simulationInProgress: true });

      frameResultNodeIdsWhenReady(["a"]);
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 30);
      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);

      expect(dispatched).toHaveLength(1);
    });
  });
});

describe("single shared framing owner (fix round 1, finding 4)", () => {
  const dispatched: AllIntents[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    useSimulationStore.setState({ nodeLookup: new Map() });
    useCameraControlsStore.setState({ isUserGestureActive: false });
    useSimulationConfigStore.setState({ isDragActive: false, simulationInProgress: false });
    dispatched.length = 0;
    useInteractionHubStore.getState().registry.clear();
    useInteractionHubStore.getState().registerHandler("probe", {
      canHandle: () => true,
      handle: (intent) => {
        dispatched.push(intent);
        return false;
      },
    });
    __resetFrameOwnershipForTest();
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    useInteractionHubStore.getState().registry.clear();
    __resetFrameOwnershipForTest();
  });

  const seedPositions = (ids: string[]) =>
    useSimulationStore.setState({
      nodeLookup: new Map(ids.map((id) => [id, { id, label: id, x: 10, y: 0, z: 0 }])),
    });

  it("a second claim cancels the first — only the latest request ever lands", () => {
    seedPositions(["a", "b"]);
    claimFrameRequest(["a"]);
    claimFrameRequest(["b"]);

    vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS * 2);

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({ target: { ids: ["b"] } });
  });

  it("isBlockFramingActive is true only for the duration of withBlockFramingOwnership's run", async () => {
    expect(isBlockFramingActive()).toBe(false);
    let observedDuring = false;
    await withBlockFramingOwnership(async () => {
      observedDuring = isBlockFramingActive();
    });
    expect(observedDuring).toBe(true);
    expect(isBlockFramingActive()).toBe(false);
  });

  it("clears isBlockFramingActive even if the wrapped run throws", async () => {
    await expect(
      withBlockFramingOwnership(async () => {
        throw new Error("boom");
      })
    ).rejects.toThrow("boom");
    expect(isBlockFramingActive()).toBe(false);
  });

  it("stays active for the FULL duration of the outer run when an older and a newer withBlockFramingOwnership overlap (supersede scenario)", async () => {
    let innerObservedActive = false;
    let outerStillActiveAfterInnerEnds = false;

    const outer = withBlockFramingOwnership(async () => {
      await withBlockFramingOwnership(async () => {
        innerObservedActive = isBlockFramingActive();
      });
      // The inner (nested) run's own `finally` already fired by this point;
      // a boolean flag would have cleared ownership here even though the
      // OUTER run (analogous to an in-flight older `goToBlock`) is still going.
      outerStillActiveAfterInnerEnds = isBlockFramingActive();
    });

    await outer;
    expect(innerObservedActive).toBe(true);
    expect(outerStillActiveAfterInnerEnds).toBe(true);
    expect(isBlockFramingActive()).toBe(false);
  });

  it("beginning a new block-owned run cancels a still-pending prior claim", async () => {
    seedPositions(["a", "b"]);
    claimFrameRequest(["a"]); // e.g. a stray per-commit claim from before

    await withBlockFramingOwnership(async () => {
      claimFrameRequest(["b"]);
    });

    vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS * 2);
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({ target: { ids: ["b"] } });
  });
});

describe("a one-node result reaches the camera through the shared framing clamp", () => {
  const focusAndFrameSphere = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    vi.useFakeTimers();
    focusAndFrameSphere.mockClear();
    useCameraControlsStore.setState({ isUserGestureActive: false });
    useSimulationConfigStore.setState({ isDragActive: false, simulationInProgress: false });
    useSimulationStore.setState({
      nodeLookup: new Map([["solo", { id: "solo", label: "Solo", x: 25, y: 0, z: 0 }]]),
    });
    useInteractionHubStore.getState().registry.clear();
    // The REAL handler, wired as `createInteractionHandlers` wires it except
    // for positions (read from the same simulation store here) and the
    // director (a spy). Its framing scale uses the production default.
    useInteractionHubStore.getState().registerHandler(
      "cameraFocus",
      new CameraFocusHandler({
        getDirector: () =>
          ({ focusAndFrameSphere }) as unknown as NonNullable<
            ReturnType<ConstructorParameters<typeof CameraFocusHandler>[0]["getDirector"]>
          >,
        getPosition: (id) => {
          const node = useSimulationStore.getState().nodeLookup.get(id);
          return node ? { x: node.x ?? 0, y: node.y ?? 0, z: node.z ?? 0 } : null;
        },
        getAllNodeIds: () => useSimulationStore.getState().nodeLookup.keys(),
        setOrbitTarget: () => {},
        prefersReducedMotion: () => false,
      })
    );
    __resetFrameOwnershipForTest();
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    useInteractionHubStore.getState().registry.clear();
    useSimulationStore.setState({ nodeLookup: new Map() });
    __resetFrameOwnershipForTest();
  });

  it("per-commit result framing frames it with the floor radius", () => {
    claimFrameRequest(["solo"]);
    vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);

    expect(focusAndFrameSphere).toHaveBeenCalledTimes(1);
    const [, sphere] = focusAndFrameSphere.mock.calls[0];
    expect(sphere.radius).toBe(FRAMING_RADIUS_FLOOR);
    expect(sphere.center.x).toBeCloseTo(25);
  });

  it("timeline block framing (claimed inside block ownership) frames it with the floor radius", async () => {
    await withBlockFramingOwnership(async () => {
      claimFrameRequest(["solo"]);
    });
    vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);

    expect(focusAndFrameSphere).toHaveBeenCalledTimes(1);
    const [, sphere] = focusAndFrameSphere.mock.calls[0];
    expect(sphere.radius).toBe(FRAMING_RADIUS_FLOOR);
  });
});
