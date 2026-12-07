import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import {
  frameNodeSetWhenReady,
  type FrameNodeSetWhenReadyOptions,
} from "@/features/scene/camera/frameNodeSetWhenReady";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import { useSimulationConfigStore } from "@/shared/store/simulationConfigStore";

/**
 * Fraction of `ids` that must have a live, finite position before framing
 * (fix round 1, finding 6: "require positions for (nearly) all target ids",
 * not just any — a single early riser out of a hundred spawning nodes isn't
 * "ready"). Not 1.0: a rare id that never gets a position (filtered, hidden,
 * or otherwise never materialized into the layout) must not block the whole
 * request forever.
 */
export const NEARLY_ALL_POSITION_FRACTION = 0.9;

/**
 * Readiness probe: do (nearly) all of `ids` have a live, finite position?
 * Reads main-thread simulation kinematics rather than the GPU node pool's
 * rendered texture, because this runs from outside the R3F/Canvas tree
 * (`useAutoFrameOnResult`/`sequencePlayer` are not R3F components) and because
 * a node's simulation position is seeded synchronously at spawn
 * (`initializeSimulationNodePositions`), unlike the GPU pool's position
 * buffer, which can lag a topology rebuild by a frame or two.
 */
export const hasPositionsForNearlyAllIds = (
  ids: readonly string[],
  nodeLookup: ReadonlyMap<string, { x?: number; y?: number; z?: number }>
): boolean => {
  if (ids.length === 0) return false;
  let resolved = 0;
  for (const id of ids) {
    const node = nodeLookup.get(id);
    if (
      node &&
      Number.isFinite(node.x) &&
      Number.isFinite(node.y) &&
      Number.isFinite(node.z)
    ) {
      resolved += 1;
    }
  }
  return resolved / ids.length >= NEARLY_ALL_POSITION_FRACTION;
};

const hasPositionsInSimulation = (ids: readonly string[]): boolean =>
  hasPositionsForNearlyAllIds(ids, useSimulationStore.getState().nodeLookup);

/**
 * True while the user is actively orbiting/panning/dollying the camera, or
 * dragging a node (fix round 1, finding 1). Composed from two independently
 * meaningful stores — `frameNodeSetWhenReady` doesn't care which source is
 * busy, only that auto-framing must not fight or land under either gesture.
 *
 * Reads `isUserGestureActive`, NOT `cameraControlsActive` (fix round 2): the
 * latter is also set by a purely PROGRAMMATIC transition in "manual" mode —
 * this task's own frames, double-click fly-to, ViewCube, Fit — via
 * `CameraProvider.tsx`'s `markActiveFromUpdate` on every `update` event. That
 * made `cameraControlsActive` fire on this task's OWN camera movement,
 * dropping every frame requested while a PRIOR frame was still animating
 * (2-3s), and left a multi-record Expand compound framed on a partial set.
 * `isUserGestureActive` (`attachUserGestureTracking`) only ever reflects
 * real pointer/wheel input on the camera.
 */
const isUserBusy = (): boolean =>
  useCameraControlsStore.getState().isUserGestureActive ||
  useSimulationConfigStore.getState().isDragActive;

/** See `FrameNodeSetWhenReadyDeps.getGestureGeneration` (fix round 4). */
const getGestureGeneration = (): number => useCameraControlsStore.getState().gestureGeneration;

/**
 * True while the physics sim is still actively settling (fix round 1, finding
 * 6). Same worker-alpha-driven signal `useCameraNudge.ts` already reads for
 * "did the sim just start/stop moving" — see `useSimulationWorker.ts`'s
 * alpha-vs-alphaMin sync.
 */
const isSimulationSettling = (): boolean =>
  useSimulationConfigStore.getState().simulationInProgress;

/**
 * Dispatches through the same `CameraFocusHandler` seam double-click fly-to
 * uses (task 08/09: "same intent, same handler"), via `dispatchIntent` since
 * there is no originating pointer event here. `mode: "manual"` mirrors the
 * double-click wiring; the handler doesn't currently branch on `mode`.
 */
const dispatchCameraFocusForNodes = (ids: string[]): void => {
  useInteractionHubStore.getState().dispatchIntent({
    type: "cameraFocus",
    mode: "manual",
    target: { type: "nodes", ids },
  });
};

/**
 * Frame `ids` once (nearly) all of them have a live position and the
 * simulation isn't actively settling (bounded), and the user isn't touching
 * the camera or a node (fix round 1, findings 1 and 6). A no-op for an empty
 * id list. Returns a canceller.
 *
 * `frame` defaults to framing exactly `ids` as a subset (`dispatchCameraFocusForNodes`);
 * a caller that wants the same settle-based/gesture-aware wait but a
 * different terminal action can override it — `ids` is still used for the
 * readiness/positions probe either way. `presetActions.ts`'s H3 reframe
 * (fix round 2) passes its own callback that calls `fitCameraToGraph()`
 * directly, so its end state (sphere, target, `orbitTarget: null`) is
 * identical to an explicit Fit's, not just the same fixed `minDistance` a
 * `CameraFocusHandler`-routed "whole graph" frame would give (fix round 1's
 * approach, since reverted — see `presetActions.ts`'s doc).
 */
export const frameResultNodeIdsWhenReady = (
  ids: readonly string[],
  frame: (ids: string[]) => void = dispatchCameraFocusForNodes,
  options?: FrameNodeSetWhenReadyOptions
): (() => void) => {
  if (ids.length === 0) return () => {};
  return frameNodeSetWhenReady(
    ids,
    {
      hasPositions: hasPositionsInSimulation,
      isSimulationSettling,
      isUserBusy,
      getGestureGeneration,
      frame,
    },
    options
  );
};

// --- Single shared framing owner (fix round 1, finding 4) -----------------
//
// `useAutoFrameOnResult` (per query commit) and `sequencePlayer.goToBlock`
// (per timeline block) each want to move the camera, but `goToBlock`'s own
// shrink/grow loop RE-ENABLES queries through the exact same producer-result
// choke point the per-commit hook listens on — so without a shared slot, both
// independently issued a frame request for the same reconciliation, and
// whichever landed last (usually the per-commit hook's own ~450ms-later,
// PARTIAL one) visibly moved the camera a second time. There is now exactly
// one shared "which frame request currently owns the camera" slot; claiming
// it always cancels whatever was previously in flight.

let blockFramingDepth = 0;
let activeCancel: (() => void) | null = null;

/**
 * True while at least one `goToBlock` run is reconciling. A DEPTH counter,
 * not a boolean: `sequencePlayer.ts`'s own supersede handling means an older
 * and a newer `goToBlock` call can legitimately overlap in flight (the older
 * one keeps running, checking a token, until it notices it's stale) — a
 * plain boolean would have the older run's `finally` clear ownership while
 * the newer run is still reconciling. The per-commit hook checks this and
 * drops (never queues) ids that arrive during this window instead of
 * competing with the block's own frame.
 */
export const isBlockFramingActive = (): boolean => blockFramingDepth > 0;

const blockStartListeners = new Set<() => void>();

/**
 * Notified the instant a `goToBlock` run begins (fix round 2 minor): the
 * per-commit hook uses this to drop whatever it had pending IMMEDIATELY,
 * not just reactively the next time it happens to see a new record. Without
 * this, a commit debounce already pending when a block starts — one whose
 * block never itself registers a frameworthy record (an empty block, or one
 * whose queries were all already enabled) — would still fire on its own
 * schedule, uncoordinated with the block.
 */
export const onBlockFramingStart = (listener: () => void): (() => void) => {
  blockStartListeners.add(listener);
  return () => blockStartListeners.delete(listener);
};

/**
 * Scopes `isBlockFramingActive()` around a `goToBlock` run, and cancels
 * whatever frame request (block or commit) was previously active the instant
 * a new block reconciliation begins — a stale pending frame from the
 * PREVIOUS block must never land mid-reconcile of a new one.
 */
export const withBlockFramingOwnership = async <T>(run: () => Promise<T>): Promise<T> => {
  blockFramingDepth += 1;
  activeCancel?.();
  activeCancel = null;
  for (const listener of blockStartListeners) listener();
  try {
    return await run();
  } finally {
    blockFramingDepth -= 1;
  }
};

/**
 * Cancels whichever frame request currently owns the shared slot, without
 * issuing a new one (fix round 4). An explicit user Fit calls this: a
 * result frame still waiting on positions or its settle debounce would
 * otherwise land a moment after the Fit and pull the camera back to the
 * result, making the button look like it did nothing.
 */
export const cancelActiveFrameRequest = (): void => {
  activeCancel?.();
  activeCancel = null;
};

/**
 * Claims the shared framing slot: cancels whatever request was previously in
 * flight, then issues a new one for `ids`. `useAutoFrameOnResult`,
 * `sequencePlayer`, and `presetActions.ts`'s H3 reframe all call this (never
 * `frameResultNodeIdsWhenReady` directly) so only one `focusAndFrameSphere`/
 * `CameraFocusHandler` chain is ever outstanding at a time, whichever kind of
 * frame last claimed it. The 2D toggle's reframe (`dimensionalityReframe.ts`,
 * #108) claims it too, with `options.minDelayMs` to wait out the flatten. Callers are expected to have already filtered out
 * an empty `ids` — this is a defensive fallback, not a substitute (an
 * empty-ids call still cancels the active request, which a caller may not
 * want). `frame` is forwarded to `frameResultNodeIdsWhenReady` (see its doc);
 * omit it for the default "frame this subset" behavior.
 */
export const claimFrameRequest = (
  ids: readonly string[],
  frame?: (ids: string[]) => void,
  options?: FrameNodeSetWhenReadyOptions
): (() => void) => {
  cancelActiveFrameRequest();
  if (ids.length === 0) return () => {};
  const cancel = frameResultNodeIdsWhenReady(ids, frame, options);
  activeCancel = cancel;
  return cancel;
};

/** Test-only: reset the shared ownership state between cases. */
export const __resetFrameOwnershipForTest = (): void => {
  activeCancel?.();
  blockFramingDepth = 0;
  activeCancel = null;
};
