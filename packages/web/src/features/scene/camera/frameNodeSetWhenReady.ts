import { cancelScheduled, schedule, type TimerHandle } from "@/shared/lib/deterministicClock";

/**
 * New nodes spawn near their parent, then physics moves them — framing the
 * instant a query commits would catch them mid-clump. Polling interval between
 * readiness checks (task 09 spec: retry on later frames, bounded).
 */
export const POSITION_POLL_INTERVAL_MS = 100;

/**
 * Bounds the retry at ~2.5s (fix round 1, finding 6: "gate on the cooling
 * signal... with a bounded cap (about 2.5s)"). Past this, a still-settling
 * simulation no longer blocks framing (large graphs can take several seconds
 * to fully cool — see the renderer analysis — and never framing at all would
 * be a worse regression than framing a still-slightly-moving scene), but a
 * still-busy camera/drag (`isUserBusy`) is never overridden by the cap: user
 * intent always wins, unconditionally.
 */
export const MAX_POSITION_POLL_ATTEMPTS = 25;

/**
 * Once positions exist and the simulation isn't settling, wait this long
 * before actually framing — a "short debounce after positions appear" (task
 * 09 spec), on top of (not instead of) the simulation-cooling gate above.
 */
export const FRAME_SETTLE_DEBOUNCE_MS = 250;

export interface FrameNodeSetWhenReadyDeps {
  /** Whether the target ids have enough live position data to frame usefully
   * (production: "nearly all" of them, not just one — see `resultFraming.ts`). */
  hasPositions: (ids: readonly string[]) => boolean;
  /** True while the physics sim is still actively settling (worker alpha above
   * its floor). A SOFT gate: honored up to `MAX_POSITION_POLL_ATTEMPTS`, then
   * ignored so a slow-to-settle large graph still eventually frames. */
  isSimulationSettling: () => boolean;
  /**
   * True while the user is actively orbiting/panning/dolly-ing the camera, or
   * dragging a node (fix round 1, finding 1; wait-vs-drop semantics corrected
   * in fix round 2). Busy already true AT CLAIM TIME (before this request
   * ever observed the user as NOT busy) is waited out, bounded, the same as
   * any other "not ready yet" reason. Busy that STARTS after this request
   * had already observed the user as not-busy — a gesture beginning after
   * the claim — drops the request PERMANENTLY instead: user intent wins,
   * and framing must never land the moment a fresh gesture lets go.
   */
  isUserBusy: () => boolean;
  /**
   * The store's monotonic count of user gesture STARTS (fix round 4;
   * production: `cameraControlsStore.gestureGeneration`). Captured when the
   * request is made and compared at every later poll and when the settle
   * debounce fires; any change drops the request permanently.
   *
   * `isUserBusy` alone is a live read, so it cannot see a gesture that
   * started and ENDED between two checks: a quick drag or a single wheel
   * tick inside the 250 ms settle window, or inside one 100 ms poll
   * interval, reads "not busy" again by the next check and the frame used
   * to land right after the user moved. A gesture already in progress when
   * the request is made was counted before the capture, so it is still
   * waited out (see `isUserBusy`), not dropped.
   */
  getGestureGeneration: () => number;
  /** Invoked exactly once, with the exact ids passed to `frameNodeSetWhenReady`. */
  frame: (ids: string[]) => void;
}

export interface FrameNodeSetWhenReadyOptions {
  /**
   * Hold this long before the first readiness check (#108: the 2D toggle
   * waits out the flatten glide, `PLANE_CONSTRAINT_SETTLE_MS`, which the
   * bounded settling wait alone would cut short). The gesture latch is still
   * captured at request time, so a camera gesture during the hold drops the
   * request; a cancel during it stops it too. Default 0: check at once.
   */
  minDelayMs?: number;
  /**
   * The camera's part while the ids settle (#206: a graph that arrives in an
   * empty Scene). Asked at each poll that finds the ids positioned, the user
   * not busy, and the simulation still settling; the settled `frame` still
   * follows. Without it the camera held the pose it had over the empty Scene
   * for the whole settling wait, up to the cap, and only then moved: a layout
   * that stood still from the start read as a graph that shrank seconds after
   * it arrived. It is asked again at every poll so it can keep a layout that
   * is still spreading in view; whether the camera needs to move is its own
   * call. A gesture drops it with the rest of the request.
   */
  whileSettling?: (ids: string[]) => void;
  /**
   * Called exactly once, when the request is over for whatever reason: it
   * framed, it was cancelled, a gesture dropped it, or it gave up.
   */
  onEnd?: () => void;
}

/**
 * Waits for `ids` to have live positions and the simulation to stop actively
 * settling (bounded retry across ticks; the settling check alone is capped
 * separately, see `MAX_POSITION_POLL_ATTEMPTS`'s doc), then frames them after
 * a short settle debounce, instead of a fixed timer. See `isUserBusy`'s doc
 * for the wait-vs-drop distinction. Returns a canceller; calling it stops any
 * pending poll or debounce from ever framing.
 */
export const frameNodeSetWhenReady = (
  ids: readonly string[],
  deps: FrameNodeSetWhenReadyDeps,
  options: FrameNodeSetWhenReadyOptions = {}
): (() => void) => {
  const idList = [...ids];
  let cancelled = false;
  let timer: TimerHandle | null = null;
  // Becomes true the first time a poll observes the user as NOT busy. Any
  // busy observation before that point is "busy at claim time" (wait it
  // out); any busy observation AFTER is a gesture that began following the
  // claim (drop permanently) — see `isUserBusy`'s doc on `FrameNodeSetWhenReadyDeps`.
  let observedNotBusy = false;
  // ONE shared budget for the ENTIRE request — position-wait, busy-wait, AND
  // every settle-time reheat re-poll all draw from this same counter, never
  // a fresh one (fix round 3 minor). A settle-time reheat consumes a unit
  // too (see `settleThenFrame`): a simulation that keeps reporting "not
  // settling" at each poll's schedule-time check but "settling again" at
  // each settle's fire-time check would otherwise never decrement anything
  // (the fast "immediately ready" path below never touches this counter on
  // its own) and could re-arm a fresh ~2.5s wait forever.
  let attemptsRemaining = MAX_POSITION_POLL_ATTEMPTS;
  // Latch (fix round 4): see `getGestureGeneration`'s doc.
  const gestureGenerationAtRequest = deps.getGestureGeneration();
  const gestureStartedSinceRequest = () =>
    deps.getGestureGeneration() !== gestureGenerationAtRequest;
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    options.onEnd?.();
  };

  const settleThenFrame = (viaTimeoutFallback: boolean) => {
    timer = schedule(() => {
      timer = null;
      if (cancelled) return;
      // A gesture that started (and possibly already ended) during the
      // settle window: the live check below would miss it.
      if (gestureStartedSinceRequest()) return end();
      // Reaching settle at all means a poll already observed not-busy, so
      // any busy seen here is necessarily a gesture that started after the
      // claim — always a permanent drop, never a wait.
      if (deps.isUserBusy()) return end();
      // Re-check settling too (fix round 2 minor): the poll that scheduled
      // this settle timer can have read a pre-spawn "not settling" before
      // the simulation was actually flagged in-progress. If it has
      // genuinely started moving again since, go back to waiting for it to
      // cool rather than framing a still-moving scene — UNLESS this settle
      // was itself already reached via the bounded-cap fallback (the
      // large-graph case, where settling was never going to clear): that
      // decision was already made once, and must not be re-litigated
      // forever by re-arming a fresh bound every 250ms.
      if (!viaTimeoutFallback && deps.isSimulationSettling()) {
        if (attemptsRemaining > 0) attemptsRemaining -= 1;
        poll();
        return;
      }
      deps.frame(idList);
      end();
    }, FRAME_SETTLE_DEBOUNCE_MS);
  };

  const poll = () => {
    if (cancelled) return;
    if (gestureStartedSinceRequest()) return end(); // permanent drop
    const timedOut = attemptsRemaining <= 0;

    if (deps.isUserBusy()) {
      if (observedNotBusy) return end(); // began after the claim — permanent drop
      if (timedOut) return end(); // busy since claim, never cleared — give up quietly
      attemptsRemaining -= 1;
      timer = schedule(() => {
        timer = null;
        poll();
      }, POSITION_POLL_INTERVAL_MS);
      return;
    }
    observedNotBusy = true;

    const positionsReady = deps.hasPositions(idList);
    // The simulation-settling check is a SOFT gate: honored normally, but
    // ignored once the bounded cap is hit so a slow-to-settle large graph
    // still eventually frames rather than never framing at all.
    if (positionsReady && (!deps.isSimulationSettling() || timedOut)) {
      settleThenFrame(timedOut);
      return;
    }
    if (timedOut) return end(); // give up quietly — nothing to frame yet
    // Positioned but still settling: the camera's part (see `whileSettling`).
    if (positionsReady) options.whileSettling?.(idList);
    attemptsRemaining -= 1;
    timer = schedule(() => {
      timer = null;
      poll();
    }, POSITION_POLL_INTERVAL_MS);
  };

  const minDelayMs = options.minDelayMs ?? 0;
  if (minDelayMs > 0) {
    timer = schedule(() => {
      timer = null;
      poll();
    }, minDelayMs);
  } else {
    poll();
  }

  return () => {
    cancelled = true;
    if (timer !== null) cancelScheduled(timer);
    timer = null;
    end();
  };
};
