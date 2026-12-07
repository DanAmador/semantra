// @vitest-environment jsdom
//
// Deliberately does NOT mock `resultFraming.ts` — the task 09 review found
// six integration bugs hidden specifically because `useAutoFrameOnResult.test.ts`
// mocks that seam. This file drives the REAL `resultFraming` (real
// `frameNodeSetWhenReady`, real simulation-store readiness) and asserts on
// the REAL dispatched intent via a probe handler on the real interaction hub
// — the same end-to-end path production code runs.
import { cleanup, renderHook } from "@testing-library/react";
import { PerspectiveCamera } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAutoFrameOnResult } from "./useAutoFrameOnResult";

import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import { resultIdForNamedQuery, type NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import type { AllIntents } from "@/features/interaction/intents";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { FRAME_SETTLE_DEBOUNCE_MS, POSITION_POLL_INTERVAL_MS } from "@/features/scene/camera/frameNodeSetWhenReady";
import { attachUserGestureTrackingToStore } from "@/features/scene/camera/userGestureTracking";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import { useSimulationConfigStore } from "@/shared/store/simulationConfigStore";
import type { CameraControlsImpl } from "@/shared/types/cameraControls";

const seedPositions = (ids: string[]) =>
  useSimulationStore.setState({
    nodeLookup: new Map(ids.map((id) => [id, { id, label: id, x: 10, y: 0, z: 0 }])),
  });

/** Mirrors `CameraProvider.tsx`'s real event shape, so this suite can drive
 * an actual camera gesture (dispatched events) rather than poking
 * `isUserGestureActive` directly. */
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

describe("useAutoFrameOnResult, end to end (fix round 1: real resultFraming, not mocked)", () => {
  const dispatched: AllIntents[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    dispatched.length = 0;
    queryResultRegistry.clear();
    useNamedQueryStore.getState().clear();
    useSimulationStore.setState({ nodeLookup: new Map() });
    useCameraControlsStore.setState({ isUserGestureActive: false });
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
    useInteractionHubStore.getState().registry.clear();
  });

  it("dispatches a real cameraFocus intent for a real remote-query commit", () => {
    seedPositions(["a", "b"]);
    const { unmount } = renderHook(() => useAutoFrameOnResult());

    queryResultRegistry.register({
      kind: "materialization",
      resultId: "named:remote:q1",
      sourceId: "s",
      materializationId: "q1",
      nodeIds: new Set(["a", "b"]),
      provenance: { producerKind: "remote", sourceId: "s" },
    });

    vi.advanceTimersByTime(300 + FRAME_SETTLE_DEBOUNCE_MS);

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({
      type: "cameraFocus",
      target: { type: "nodes", ids: ["a", "b"] },
    });
    unmount();
  });

  it("never dispatches for a real semantic-sink (generator) record", () => {
    seedPositions(["a"]);
    const { unmount } = renderHook(() => useAutoFrameOnResult());

    queryResultRegistry.register({
      kind: "generator",
      resultId: "named:sink1",
      sourceId: "",
      nodeIds: new Set(["a"]),
      scoreByNodeId: new Map([["a", 0.9]]),
      provenance: { producerKind: "sink" },
    });

    vi.advanceTimersByTime(300 + FRAME_SETTLE_DEBOUNCE_MS);

    expect(dispatched).toHaveLength(0);
    unmount();
  });

  it("does not move the camera while the user is actively orbiting it (a REAL dispatched drag gesture, not a poked flag)", () => {
    // Fix round 2: drives the actual signal path end to end — a real
    // 'controlstart' event through `attachUserGestureTrackingToStore`, the
    // exact wiring `CameraProvider.tsx` mounts.
    const emitter = new FakeCameraControlsEmitter();
    const detach = attachUserGestureTrackingToStore(emitter);

    seedPositions(["a"]);
    emitter.dispatch("controlstart");
    const { unmount } = renderHook(() => useAutoFrameOnResult());

    queryResultRegistry.register({
      kind: "materialization",
      resultId: "named:remote:q1",
      sourceId: "s",
      materializationId: "q1",
      nodeIds: new Set(["a"]),
      provenance: { producerKind: "remote", sourceId: "s" },
    });

    vi.advanceTimersByTime(300 + FRAME_SETTLE_DEBOUNCE_MS * 20);

    expect(dispatched).toHaveLength(0);
    unmount();
    detach();
  });

  it("does not frame a system-authored bootstrap load (e.g. the demo's load-all:), only a user commit", () => {
    seedPositions(["a"]);
    const systemQuery: NamedQuery = {
      id: "load-all:src",
      handle: "loadallsrc",
      producer: { kind: "remote" } as NamedQuery["producer"],
      origin: "system",
    };
    useNamedQueryStore.getState().upsert(systemQuery);
    const { unmount } = renderHook(() => useAutoFrameOnResult());

    queryResultRegistry.register({
      kind: "materialization",
      resultId: "named:remote:load-all:src",
      sourceId: "s",
      materializationId: "load-all:src",
      nodeIds: new Set(["a"]),
      provenance: { producerKind: "remote", sourceId: "s" },
    });

    vi.advanceTimersByTime(300 + FRAME_SETTLE_DEBOUNCE_MS);

    expect(dispatched).toHaveLength(0);
    unmount();
  });

  it("does frame a user-authored remote commit for the same shape of query", () => {
    seedPositions(["a"]);
    const userQuery: NamedQuery = {
      id: "wikidata:seed:x",
      handle: "seedx",
      producer: { kind: "remote" } as NamedQuery["producer"],
      origin: "user",
    };
    useNamedQueryStore.getState().upsert(userQuery);
    const { unmount } = renderHook(() => useAutoFrameOnResult());

    queryResultRegistry.register({
      kind: "materialization",
      resultId: "named:remote:wikidata:seed:x",
      sourceId: "s",
      materializationId: "wikidata:seed:x",
      nodeIds: new Set(["a"]),
      provenance: { producerKind: "remote", sourceId: "s" },
    });

    vi.advanceTimersByTime(300 + FRAME_SETTLE_DEBOUNCE_MS);

    expect(dispatched).toHaveLength(1);
    unmount();
  });
});

describe("useAutoFrameOnResult, an arriving Dataset (#206)", () => {
  const dispatched: AllIntents[] = [];
  const emitter = new FakeCameraControlsEmitter();
  const fit = { camera: new PerspectiveCamera(35, 1.6), moveTo: vi.fn(), dollyTo: vi.fn(), setFocalOffset: vi.fn() };
  let detach: () => void;

  /** A user query over one Dataset: an import's `load` by default. */
  const userQuery = (id: string, operation = "load"): NamedQuery => ({
    id,
    handle: id.replace(/\W/g, ""),
    producer: {
      kind: "remote",
      plan: { connectorId: "imported", sourceId: "s", sourceName: "Sample", operation: { kind: operation } },
    } as NamedQuery["producer"],
    origin: "user",
  });
  const registerResult = (query: NamedQuery, nodeIds: string[]) => {
    useNamedQueryStore.getState().upsert(query);
    queryResultRegistry.register({
      kind: "materialization",
      resultId: resultIdForNamedQuery(query),
      sourceId: "s",
      materializationId: query.id,
      nodeIds: new Set(nodeIds),
      provenance: { producerKind: "remote", sourceId: "s" },
    });
  };
  /** A drag on the canvas that moves the camera. */
  const orbit = () => {
    emitter.dispatch("controlstart");
    emitter.dispatch("control");
    emitter.dispatch("controlend");
  };
  const cuts = () => fit.moveTo.mock.calls.filter((call) => call[3] === false).length;

  beforeEach(() => {
    vi.useFakeTimers();
    dispatched.length = 0;
    fit.moveTo.mockClear();
    fit.dollyTo.mockClear();
    queryResultRegistry.clear();
    useNamedQueryStore.getState().clear();
    useSimulationStore.setState({ nodeLookup: new Map() });
    detach = attachUserGestureTrackingToStore(emitter);
    useCameraControlsStore.setState({
      cameraControls: fit as unknown as CameraControlsImpl,
      isUserGestureActive: false,
      cameraMode: "manual",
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
    cleanup();
    useInteractionHubStore.getState().registry.clear();
    useCameraControlsStore.setState({ cameraControls: null });
    useSimulationStore.setState({ nodeLookup: new Map() });
  });

  /** The first import into the empty Scene the hook mounted on, settled. */
  const importFirst = (nodeIds: string[]) => {
    registerResult(userQuery("load:first"), nodeIds);
    seedPositions(nodeIds);
    vi.advanceTimersByTime(300 + FRAME_SETTLE_DEBOUNCE_MS);
  };

  it("frames the first import as Fit does, at once, and a second import leaves a camera the person has moved", () => {
    renderHook(() => useAutoFrameOnResult());

    // The first import, into an empty Scene, its layout still settling.
    useSimulationConfigStore.setState({ simulationInProgress: true });
    registerResult(userQuery("load:first"), ["a", "b"]);
    seedPositions(["a", "b"]);
    vi.advanceTimersByTime(300);

    expect(fit.moveTo).toHaveBeenCalledTimes(1);
    expect(fit.moveTo).toHaveBeenLastCalledWith(10, 0, 0, false);
    useSimulationConfigStore.setState({ simulationInProgress: false });
    vi.advanceTimersByTime(300 + FRAME_SETTLE_DEBOUNCE_MS);
    // The layout stood still: the frame it got at once is the one it keeps.
    expect(fit.moveTo).toHaveBeenCalledTimes(1);
    expect(dispatched).toHaveLength(0);

    // The person orbits, then imports a second Dataset.
    orbit();
    seedPositions(["a", "b", "c", "d"]);
    registerResult(userQuery("load:second"), ["c", "d"]);
    vi.advanceTimersByTime(300 + FRAME_SETTLE_DEBOUNCE_MS * 4);

    expect(fit.moveTo).toHaveBeenCalledTimes(1);
    expect(dispatched).toHaveLength(0);
  });

  it("does not cut to an expand of the only node on screen: its record is every node, the Scene was not empty", () => {
    renderHook(() => useAutoFrameOnResult());
    registerResult(userQuery("find:seed", "lookup"), ["seed"]);
    seedPositions(["seed"]);
    vi.advanceTimersByTime(300 + FRAME_SETTLE_DEBOUNCE_MS);
    expect(cuts()).toBe(1);
    // The person zooms in on the node, then expands it.
    orbit();

    seedPositions(["seed", "n1", "n2", "n3"]);
    useSimulationConfigStore.setState({ simulationInProgress: true });
    registerResult(userQuery("expand:seed", "expand"), ["seed", "n1", "n2", "n3"]);
    vi.advanceTimersByTime(300 + POSITION_POLL_INTERVAL_MS * 5);

    // No cut, and nothing at all while the layout settles ...
    expect(cuts()).toBe(1);
    expect(fit.moveTo).toHaveBeenCalledTimes(1);
    expect(dispatched).toHaveLength(0);

    // ... then the eased frame of the result's own nodes, as before #206.
    useSimulationConfigStore.setState({ simulationInProgress: false });
    vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS + FRAME_SETTLE_DEBOUNCE_MS);
    expect(fit.moveTo).toHaveBeenCalledTimes(1);
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({
      type: "cameraFocus",
      target: { type: "nodes", ids: ["seed", "n1", "n2", "n3"] },
    });
  });

  it("leaves the camera alone when the one Dataset is read again after the person orbited", () => {
    renderHook(() => useAutoFrameOnResult());
    importFirst(["a", "b", "c"]);
    expect(fit.moveTo).toHaveBeenCalledTimes(1);
    orbit();

    // A re-read in place: the Dataset's nodes leave the Scene, its `load` runs again, they come back.
    useSimulationStore.setState({ nodeLookup: new Map() });
    useSimulationConfigStore.setState({ simulationInProgress: true });
    registerResult(userQuery("load:first"), ["a", "b", "c"]);
    seedPositions(["a", "b", "c"]);
    vi.advanceTimersByTime(300 + POSITION_POLL_INTERVAL_MS * 40);

    expect(fit.moveTo).toHaveBeenCalledTimes(1);
    expect(dispatched).toHaveLength(0);
  });

  it("frames a Dataset read again when the person has not moved the camera", () => {
    renderHook(() => useAutoFrameOnResult());
    importFirst(["a", "b", "c"]);

    // Read again, and it comes back twice the size.
    useSimulationStore.setState({ nodeLookup: new Map() });
    registerResult(userQuery("load:first"), ["a", "b", "c"]);
    useSimulationStore.setState({
      nodeLookup: new Map(["a", "b", "c"].map((id, index) => [id, { id, label: id, x: index * 900, y: 0, z: 0 }])),
    });
    vi.advanceTimersByTime(300 + FRAME_SETTLE_DEBOUNCE_MS);

    expect(fit.moveTo).toHaveBeenCalledTimes(2);
    expect(fit.moveTo).toHaveBeenLastCalledWith(900, 0, 0, false);
  });

  it("treats a Dataset whose query was removed and imported anew as a first arrival, moved camera or not", () => {
    renderHook(() => useAutoFrameOnResult());
    importFirst(["a", "b"]);
    orbit();

    // The person removes the Dataset's query, and with it its result.
    useNamedQueryStore.getState().clear();
    queryResultRegistry.clear();
    useSimulationStore.setState({ nodeLookup: new Map() });
    importFirst(["a", "b"]);

    expect(fit.moveTo).toHaveBeenCalledTimes(2);
  });

  it("still frames a query's result in a Scene the person has moved the camera in (#57)", () => {
    seedPositions(["a", "b", "c"]);
    renderHook(() => useAutoFrameOnResult());
    orbit();

    // Not a Dataset load: a lookup the person asked for.
    registerResult(userQuery("find:c", "lookup"), ["c"]);
    vi.advanceTimersByTime(300 + FRAME_SETTLE_DEBOUNCE_MS);

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({ type: "cameraFocus", target: { type: "nodes", ids: ["c"] } });
  });

  it("frames a burst's nodes when only part of it is a Dataset load", () => {
    seedPositions(["a", "b", "c", "d"]);
    renderHook(() => useAutoFrameOnResult());
    orbit();

    registerResult(userQuery("load:second"), ["c"]);
    registerResult(userQuery("find:d", "lookup"), ["d"]);
    vi.advanceTimersByTime(300 + FRAME_SETTLE_DEBOUNCE_MS);

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({ type: "cameraFocus", target: { type: "nodes", ids: ["c", "d"] } });
  });

  it("keeps the canceller of a frame still pending when a later load asks for none: nothing lands after unmount", () => {
    seedPositions(["a", "b", "c", "d"]);
    const { unmount } = renderHook(() => useAutoFrameOnResult());
    orbit();
    useSimulationConfigStore.setState({ simulationInProgress: true });

    // A lookup the person asked for claims a frame, which waits for the layout to settle ...
    registerResult(userQuery("find:c", "lookup"), ["c"]);
    vi.advanceTimersByTime(250);
    // ... then a Dataset loads, which is not framed (the person moved the camera).
    registerResult(userQuery("load:second"), ["d"]);
    vi.advanceTimersByTime(250);

    unmount();
    useSimulationConfigStore.setState({ simulationInProgress: false });
    vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 3 + FRAME_SETTLE_DEBOUNCE_MS);

    expect(dispatched).toHaveLength(0);
  });
});
