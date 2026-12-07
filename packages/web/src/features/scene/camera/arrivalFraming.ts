import { keepGraphInView, personMovedCameraSinceFit, type GraphFrame } from "@/features/scene/camera/fitCameraToGraph";
import { claimFrameRequest } from "@/features/scene/camera/resultFraming";
import { LIMIT_WAIT_FRAMES, zoomLimitFramesApplied } from "@/features/scene/camera/zoomLimitFrames";
import { renderQueue } from "@/features/scene/canvas/render/renderQueue";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { cancelScheduled, schedule, type TimerHandle } from "@/shared/lib/deterministicClock";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";

/**
 * How long after the Scene fills from empty a result may still say it was the
 * one that filled it. The result's record is registered in the same task
 * chain as its nodes are spawned (`runNamedQuery`), so the two are
 * milliseconds apart in either order; the window only has to outlast that.
 * It is what keeps a Scene filled by something that frames nothing (the
 * demo's bootstrap load, a timeline block) from making the next result, a
 * minute later, look like an arrival in an empty Scene.
 */
export const EMPTY_SCENE_WINDOW_MS = 500;

/** Tells a burst of results whether the Scene was empty before it. */
export interface EmptySceneWatch {
  /**
   * Whether the Scene held no node before the burst now being framed: it
   * filled from empty within the window (or while the burst was pending), or
   * it is still empty. Asking uses the answer up.
   */
  take: () => boolean;
  stop: () => void;
}

/**
 * Watches the Scene fill from empty (#206), the same 0 to N step
 * `GraphAutoFit` watches. "Every node in the Scene is in the result" does not
 * say the Scene was empty: the record of an expand lists the node it started
 * from, and a Dataset read again lists every node it had. Only this does.
 * `isBurstPending` says whether results are waiting to be framed; while they
 * are, the answer is kept for them past the window.
 */
export const watchEmptyScene = (isBurstPending: () => boolean): EmptySceneWatch => {
  let filled = false;
  let timer: TimerHandle | null = null;
  const clearTimer = () => {
    if (timer !== null) cancelScheduled(timer);
    timer = null;
  };
  const unsubscribe = useSimulationStore.subscribe((state, previous) => {
    if (previous.nodeLookup.size !== 0 || state.nodeLookup.size === 0) return;
    filled = true;
    clearTimer();
    timer = schedule(() => {
      timer = null;
      if (!isBurstPending()) filled = false;
    }, EMPTY_SCENE_WINDOW_MS);
  });
  return {
    take: () => {
      const wasEmpty = filled || useSimulationStore.getState().nodeLookup.size === 0;
      filled = false;
      clearTimer();
      return wasEmpty;
    },
    stop: () => {
      unsubscribe();
      clearTimer();
    },
  };
};

/** What arrived, for `frameArrival`. */
export interface Arrival {
  /** Every result in the burst is a whole Dataset loading (an import, a restored `load`). */
  datasetLoad: boolean;
  /** The Scene held no node before the burst (`watchEmptyScene`). */
  intoEmptyScene: boolean;
  /**
   * The burst holds a result this Scene has not had before. False for one
   * that comes back: a Dataset read again, a query line switched off and on.
   */
  fresh: boolean;
}


/** The arrival whose follow holds `followingArrival`, so an older one ending cannot clear it. */
let following: object | null = null;

/**
 * An arrival in an empty Scene: the camera takes Fit's frame of the graph at
 * once and keeps it in view while the layout settles (`keepGraphInView`),
 * through the shared frame request, so a camera gesture drops it. The settled
 * frame is the same call once more. While it follows, the camera's own
 * movement does not hold the Scene's interaction off (`followingArrival`).
 */
const followArrival = (ids: readonly string[]): (() => void) => {
  let shown: GraphFrame | null = null;
  // The frame count when the limit first held a frame back (`keepGraphInView`'s `waitForLimit`).
  // The wait is counted in rendered frames from there (`zoomLimitFrames.ts`): only a frame grows
  // the limit, and a big import's polls kept firing with none rendered, so five polls ran out with
  // the limit still the empty Scene's and the camera cut to 400 before cutting out to the graph.
  let heldSince: number | null = null;
  const waitForLimit = () => {
    heldSince ??= zoomLimitFramesApplied();
    const waiting = zoomLimitFramesApplied() - heldSince < LIMIT_WAIT_FRAMES;
    // A Scene that renders on demand renders the frames the limit needs.
    if (waiting) renderQueue.requestFrame("arrival-zoom-limit");
    return waiting;
  };
  const look = () => {
    shown = keepGraphInView(shown, { waitForLimit });
  };
  // The settled frame is taken whatever the limit: there is nothing left to wait for.
  const settle = () => {
    shown = keepGraphInView(shown);
  };
  const token = {};
  following = token;
  useCameraControlsStore.getState().setFollowingArrival(true);
  return claimFrameRequest(ids, settle, {
    whileSettling: look,
    onEnd: () => {
      if (following !== token) return;
      following = null;
      useCameraControlsStore.getState().setFollowingArrival(false);
    },
  });
};

/**
 * Frames a burst of results that has just arrived in the Scene (#206).
 *
 * - **The Scene was empty** (a first import, a first query, a restored
 *   Scene). The camera was looking at nothing, so it takes Fit's frame at
 *   once and follows the layout until it settles (`followArrival`). Before,
 *   the result waited out the whole settling cap at the empty Scene's pose
 *   and then framed its full sphere: a graph whose layout never moved looked
 *   as if it shrank three to four seconds after it arrived. The one
 *   exception: a result that comes back (not `fresh`) to a camera the person
 *   has moved is treated as below, since the Scene was only empty for the
 *   moment its own nodes were away (a Dataset read again in place).
 * - **A Dataset loads, and the person has moved the camera since the last
 *   Fit.** The camera is theirs: it stays, and nothing is asked. The run
 *   notice offers Fit view.
 * - **Anything else**: the result's own nodes, eased to once they settle, as
 *   before (#57). That includes a result that lists every node of a Scene
 *   that was not empty (an expand of the only node on screen).
 *
 * "The person has moved the camera" is `personMovedCameraSinceFit`, and only
 * in manual mode: with Follow graph on (`cameraMode: "nudge"`) the camera
 * follows the graph by their own choice.
 *
 * Returns the request's canceller, or null when nothing was asked (whatever
 * was pending before stays pending, and stays the caller's to cancel).
 */
export const frameArrival = (
  ids: readonly string[],
  { datasetLoad, intoEmptyScene, fresh }: Arrival,
): (() => void) | null => {
  if (ids.length === 0) return null;
  const moved = useCameraControlsStore.getState().cameraMode === "manual" && personMovedCameraSinceFit();
  if (intoEmptyScene && (fresh || !moved)) return followArrival(ids);
  if (datasetLoad && moved) return null;
  return claimFrameRequest(ids);
};
