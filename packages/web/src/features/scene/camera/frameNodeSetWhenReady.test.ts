import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  FRAME_SETTLE_DEBOUNCE_MS,
  MAX_POSITION_POLL_ATTEMPTS,
  POSITION_POLL_INTERVAL_MS,
  frameNodeSetWhenReady,
} from "./frameNodeSetWhenReady";

/** Default deps: ready immediately, sim quiet, user idle — the common case. */
const makeDeps = (overrides: Partial<Parameters<typeof frameNodeSetWhenReady>[1]> = {}) => ({
  hasPositions: () => true,
  isSimulationSettling: () => false,
  isUserBusy: () => false,
  getGestureGeneration: () => 0,
  frame: vi.fn(),
  ...overrides,
});

describe("frameNodeSetWhenReady", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it("frames once, after a short settle debounce, once positions are already available and the sim is quiet", () => {
    const deps = makeDeps();
    frameNodeSetWhenReady(["a", "b"], deps);

    expect(deps.frame).not.toHaveBeenCalled();
    vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);
    expect(deps.frame).toHaveBeenCalledTimes(1);
    expect(deps.frame).toHaveBeenCalledWith(["a", "b"]);
  });

  it("retries on later ticks, bounded, until positions appear", () => {
    let ready = false;
    const deps = makeDeps({ hasPositions: vi.fn(() => ready) });

    frameNodeSetWhenReady(["a"], deps);

    vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 2);
    expect(deps.frame).not.toHaveBeenCalled();
    expect((deps.hasPositions as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThanOrEqual(2);

    ready = true;
    vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS);
    expect(deps.frame).not.toHaveBeenCalled();
    vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);
    expect(deps.frame).toHaveBeenCalledTimes(1);
  });

  describe("minDelayMs (#108: the 2D flatten)", () => {
    it("holds the first check, then frames as usual, with the full retry budget still to spend", () => {
      const deps = makeDeps({ hasPositions: vi.fn(() => true) });
      frameNodeSetWhenReady(["a"], deps, { minDelayMs: 4000 });

      vi.advanceTimersByTime(3999);
      expect(deps.hasPositions).not.toHaveBeenCalled();
      expect(deps.frame).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1 + FRAME_SETTLE_DEBOUNCE_MS);
      expect(deps.frame).toHaveBeenCalledTimes(1);
    });

    it("drops the request for a gesture that starts during the hold", () => {
      let generation = 0;
      const deps = makeDeps({ getGestureGeneration: () => generation });
      frameNodeSetWhenReady(["a"], deps, { minDelayMs: 4000 });

      vi.advanceTimersByTime(1000);
      generation += 1; // a drag or a wheel tick, already over by the time the hold ends

      vi.advanceTimersByTime(4000 + FRAME_SETTLE_DEBOUNCE_MS);
      expect(deps.frame).not.toHaveBeenCalled();
    });

    it("cancel during the hold stops it", () => {
      const deps = makeDeps();
      const cancel = frameNodeSetWhenReady(["a"], deps, { minDelayMs: 4000 });

      vi.advanceTimersByTime(1000);
      cancel();

      vi.advanceTimersByTime(4000 + FRAME_SETTLE_DEBOUNCE_MS);
      expect(deps.frame).not.toHaveBeenCalled();
    });
  });

  it("gives up quietly after the bounded number of attempts if positions never appear", () => {
    const deps = makeDeps({ hasPositions: () => false });
    frameNodeSetWhenReady(["a"], deps);

    vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * (MAX_POSITION_POLL_ATTEMPTS + 5));

    expect(deps.frame).not.toHaveBeenCalled();
  });

  it("cancel stops a pending poll from ever framing", () => {
    const deps = makeDeps({ hasPositions: () => false });
    const cancel = frameNodeSetWhenReady(["a"], deps);

    vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 2);
    cancel();

    vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * MAX_POSITION_POLL_ATTEMPTS);
    expect(deps.frame).not.toHaveBeenCalled();
  });

  it("cancel stops a pending settle debounce from ever framing", () => {
    const deps = makeDeps();
    const cancel = frameNodeSetWhenReady(["a"], deps);

    cancel();
    vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);

    expect(deps.frame).not.toHaveBeenCalled();
  });

  it("frames the exact ids passed in, not a live-re-derived set", () => {
    const deps = makeDeps();
    frameNodeSetWhenReady(["x", "y", "z"], deps);
    vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);
    expect(deps.frame).toHaveBeenCalledWith(["x", "y", "z"]);
  });

  describe("camera-gesture / node-drag guard (fix round 1 finding 1; wait-vs-drop corrected in fix round 2)", () => {
    it("waits (bounded) while busy AT CLAIM TIME, then frames once it clears — does not drop", () => {
      // Fix round 2, finding 1(a): busy already true when the request was
      // made is not "a gesture that begins after the claim" — it must be
      // waited out, not dropped. (Fix round 1's implementation dropped this
      // case permanently, which this test would have caught.)
      let busy = true;
      const deps = makeDeps({ isUserBusy: () => busy });
      frameNodeSetWhenReady(["a"], deps);

      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 3);
      expect(deps.frame).not.toHaveBeenCalled();

      busy = false;
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS);
      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);
      expect(deps.frame).toHaveBeenCalledTimes(1);
    });

    it("gives up quietly, never forcing a frame, if busy at claim never clears within the bound", () => {
      const deps = makeDeps({ isUserBusy: () => true });
      frameNodeSetWhenReady(["a"], deps);

      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * (MAX_POSITION_POLL_ATTEMPTS + 5));
      expect(deps.frame).not.toHaveBeenCalled();
    });

    it("frames normally when the user was never busy at all", () => {
      const deps = makeDeps({ isUserBusy: () => false });
      frameNodeSetWhenReady(["a"], deps);

      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);
      expect(deps.frame).toHaveBeenCalledTimes(1);
    });

    it("drops permanently once the user starts a gesture AFTER the claim (not busy at claim, becomes busy later)", () => {
      let busy = false;
      const deps = makeDeps({ isUserBusy: () => busy, hasPositions: () => false });
      frameNodeSetWhenReady(["a"], deps);

      // Not busy at claim; a gesture starts mid-poll, before positions ever
      // arrived — this is "began after the claim", so it must be dropped
      // permanently, not merely waited out.
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS);
      busy = true;
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 2);
      busy = false; // even if they stop...
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * (MAX_POSITION_POLL_ATTEMPTS + 5));

      expect(deps.frame).not.toHaveBeenCalled();
    });

    it("drops the request if the user starts a gesture during the settle debounce window", () => {
      let busy = false;
      const deps = makeDeps({ isUserBusy: () => busy });
      frameNodeSetWhenReady(["a"], deps);

      // Ready immediately, settle timer scheduled; user grabs the camera before it fires.
      busy = true;
      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);
      expect(deps.frame).not.toHaveBeenCalled();
    });

    it("checks node-drag activity through the same isUserBusy predicate", () => {
      // isUserBusy is caller-composed (isUserGestureActive || isDragActive in
      // production); the scheduler itself doesn't distinguish the two sources.
      const isDragActive = vi.fn(() => true);
      const deps = makeDeps({ isUserBusy: () => isDragActive() });
      frameNodeSetWhenReady(["a"], deps);

      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * (MAX_POSITION_POLL_ATTEMPTS + 5));
      expect(deps.frame).not.toHaveBeenCalled();
      expect(isDragActive).toHaveBeenCalled();
    });
  });

  describe("gesture-start latch across the whole wait (fix round 4)", () => {
    // A live isUserBusy() read at settle/poll time cannot see a gesture that
    // started and ENDED in between. The request captures the gesture
    // generation when it is made and drops if it has moved by any later check.

    it("drops the frame when a gesture starts AND ends inside the settle window", () => {
      let generation = 0;
      const deps = makeDeps({ getGestureGeneration: () => generation });
      frameNodeSetWhenReady(["a"], deps);

      // Ready immediately, so the settle timer is already scheduled.
      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS / 2);
      generation += 1; // a quick drag: controlstart ... controlend, busy is false again
      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);

      expect(deps.frame).not.toHaveBeenCalled();
    });

    it("drops the frame when a gesture starts and ends between two polls (no poll ever saw it busy)", () => {
      let generation = 0;
      let ready = false;
      const deps = makeDeps({
        getGestureGeneration: () => generation,
        hasPositions: () => ready,
      });
      frameNodeSetWhenReady(["a"], deps);

      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS / 2);
      generation += 1; // whole gesture inside one poll interval
      ready = true;
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 3 + FRAME_SETTLE_DEBOUNCE_MS);

      expect(deps.frame).not.toHaveBeenCalled();
    });

    it("does not hold a gesture that happened BEFORE the request against it", () => {
      let generation = 7; // earlier gestures, all finished
      const deps = makeDeps({ getGestureGeneration: () => generation });
      frameNodeSetWhenReady(["a"], deps);

      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);

      expect(deps.frame).toHaveBeenCalledTimes(1);
      generation += 1; // after the frame: irrelevant
    });

    it("waits out the SAME gesture that was already in progress at claim time (its start was already counted)", () => {
      let busy = true;
      const generation = 3; // the in-progress drag bumped this before the claim
      const deps = makeDeps({ isUserBusy: () => busy, getGestureGeneration: () => generation });
      frameNodeSetWhenReady(["a"], deps);

      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 3);
      busy = false; // the same drag ends; no new start
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS + FRAME_SETTLE_DEBOUNCE_MS);

      expect(deps.frame).toHaveBeenCalledTimes(1);
    });
  });

  describe("settle on simulation cooling, bounded (fix round 1, finding 6)", () => {
    it("waits for the simulation to stop being in progress before framing, even once positions exist", () => {
      let settling = true;
      const deps = makeDeps({ isSimulationSettling: () => settling });
      frameNodeSetWhenReady(["a"], deps);

      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 3);
      expect(deps.frame).not.toHaveBeenCalled();

      settling = false;
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS);
      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);
      expect(deps.frame).toHaveBeenCalledTimes(1);
    });

    it("frames anyway once the bounded cap is hit, even if the simulation never settles (large-graph fallback)", () => {
      const deps = makeDeps({ isSimulationSettling: () => true });
      frameNodeSetWhenReady(["a"], deps);

      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * (MAX_POSITION_POLL_ATTEMPTS + 1));
      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);

      expect(deps.frame).toHaveBeenCalledTimes(1);
    });

    it("never frames past the cap if positions still never showed up either", () => {
      const deps = makeDeps({ isSimulationSettling: () => true, hasPositions: () => false });
      frameNodeSetWhenReady(["a"], deps);

      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * (MAX_POSITION_POLL_ATTEMPTS + 5));

      expect(deps.frame).not.toHaveBeenCalled();
    });

    it("the bounded cap is about 2.5s (MAX_POSITION_POLL_ATTEMPTS * POSITION_POLL_INTERVAL_MS)", () => {
      expect(MAX_POSITION_POLL_ATTEMPTS * POSITION_POLL_INTERVAL_MS).toBeGreaterThanOrEqual(2000);
      expect(MAX_POSITION_POLL_ATTEMPTS * POSITION_POLL_INTERVAL_MS).toBeLessThanOrEqual(3000);
    });

    it("re-checks settling AT SETTLE TIME, not just at the poll that scheduled it (fix round 2 minor)", () => {
      // The poll that scheduled the settle timer can read a pre-spawn
      // "false" before the simulation is actually flagged in-progress
      // (settleThenFrame previously only re-checked isUserBusy). If the sim
      // has genuinely started settling again by the time the debounce
      // fires, that must postpone the frame, not let it through stale.
      let settling = false;
      const deps = makeDeps({ isSimulationSettling: () => settling });
      frameNodeSetWhenReady(["a"], deps);

      // Ready + not settling at the poll that scheduled the settle timer...
      settling = true; // ...but the sim starts moving again before it fires.
      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);
      expect(deps.frame).not.toHaveBeenCalled();

      settling = false;
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS);
      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);
      expect(deps.frame).toHaveBeenCalledTimes(1);
    });

    it("bounds the TOTAL wait across repeated settle-time reheats — a bursty simulation cannot retry unboundedly (fix round 3 minor)", () => {
      // Each cycle: a poll finds "not settling" (the fast path — ready
      // immediately, no poll-retry consumed) and schedules settle; by the
      // time settle actually fires, settling has resumed, forcing a re-poll.
      // If each re-poll got a FRESH bound instead of sharing ONE overall
      // budget, a simulation that keeps reheating this way would never be
      // forced through at all.
      let settlingCalls = 0;
      const deps = makeDeps({
        isSimulationSettling: () => {
          settlingCalls += 1;
          // false at the poll's own check, true at settle-fire-time,
          // alternating every call — i.e. every single cycle looks "just
          // stopped settling" at schedule time and "reheated" at fire time.
          return settlingCalls % 2 === 0;
        },
      });

      frameNodeSetWhenReady(["a"], deps);

      // Generously more real time than MAX_POSITION_POLL_ATTEMPTS cycles of
      // (near-instant poll + one FRAME_SETTLE_DEBOUNCE_MS reheat-detection)
      // could ever need, if the budget is genuinely shared and decremented.
      vi.advanceTimersByTime((MAX_POSITION_POLL_ATTEMPTS + 5) * FRAME_SETTLE_DEBOUNCE_MS);

      expect(deps.frame).toHaveBeenCalledTimes(1);
    });
  });
});

describe("frameNodeSetWhenReady: the camera's part while the ids settle (#206)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it("asks at once while the layout is still settling, at every poll after, and still frames when it has settled", () => {
    let settling = true;
    const whileSettling = vi.fn();
    const deps = makeDeps({ isSimulationSettling: () => settling });

    frameNodeSetWhenReady(["a", "b"], deps, { whileSettling });

    // No wait: the ids are positioned, so it is asked in the same tick.
    expect(whileSettling).toHaveBeenCalledTimes(1);
    expect(whileSettling).toHaveBeenCalledWith(["a", "b"]);
    expect(deps.frame).not.toHaveBeenCalled();

    vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 5);
    expect(whileSettling).toHaveBeenCalledTimes(6);

    settling = false;
    vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS + FRAME_SETTLE_DEBOUNCE_MS);
    expect(deps.frame).toHaveBeenCalledTimes(1);
    expect(whileSettling).toHaveBeenCalledTimes(6);
  });

  it("waits for positions before it asks", () => {
    let ready = false;
    const whileSettling = vi.fn();
    const deps = makeDeps({ hasPositions: () => ready, isSimulationSettling: () => true });

    frameNodeSetWhenReady(["a"], deps, { whileSettling });
    vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 3);
    expect(whileSettling).not.toHaveBeenCalled();

    ready = true;
    vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS);
    expect(whileSettling).toHaveBeenCalledTimes(1);
  });

  it("does not ask when the layout is already still: the frame itself comes after the settle debounce", () => {
    const whileSettling = vi.fn();
    const deps = makeDeps();

    frameNodeSetWhenReady(["a"], deps, { whileSettling });
    vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);

    expect(whileSettling).not.toHaveBeenCalled();
    expect(deps.frame).toHaveBeenCalledTimes(1);
  });

  it("does not ask while the person is moving the camera, nor after a gesture that started since the request", () => {
    let busy = true;
    let generation = 0;
    const whileSettling = vi.fn();
    const deps = makeDeps({
      isUserBusy: () => busy,
      isSimulationSettling: () => true,
      getGestureGeneration: () => generation,
    });

    frameNodeSetWhenReady(["a"], deps, { whileSettling });
    vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 2);
    expect(whileSettling).not.toHaveBeenCalled();

    // The gesture that was in progress at the request ends: it is asked.
    busy = false;
    vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS);
    expect(whileSettling).toHaveBeenCalledTimes(1);

    // A new gesture: the request is dropped, this and the frame alike.
    generation = 1;
    vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * (MAX_POSITION_POLL_ATTEMPTS + 5));
    expect(whileSettling).toHaveBeenCalledTimes(1);
    expect(deps.frame).not.toHaveBeenCalled();
  });

  it("a cancel stops it before it is ever asked", () => {
    let ready = false;
    const whileSettling = vi.fn();
    const deps = makeDeps({ hasPositions: () => ready, isSimulationSettling: () => true });

    const cancel = frameNodeSetWhenReady(["a"], deps, { whileSettling });
    cancel();
    ready = true;
    vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 5);

    expect(whileSettling).not.toHaveBeenCalled();
  });

  describe("onEnd: called exactly once, however the request ends", () => {
    it("after the frame", () => {
      const onEnd = vi.fn();
      const deps = makeDeps();
      frameNodeSetWhenReady(["a"], deps, { onEnd });
      expect(onEnd).not.toHaveBeenCalled();

      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);
      expect(deps.frame).toHaveBeenCalledTimes(1);
      expect(onEnd).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * 40);
      expect(onEnd).toHaveBeenCalledTimes(1);
    });

    it("on a cancel, and not again when the canceller is called twice", () => {
      const onEnd = vi.fn();
      const cancel = frameNodeSetWhenReady(["a"], makeDeps({ isSimulationSettling: () => true }), { onEnd });
      cancel();
      cancel();
      expect(onEnd).toHaveBeenCalledTimes(1);
    });

    it("when a gesture drops the request while it polls", () => {
      let generation = 0;
      const onEnd = vi.fn();
      const deps = makeDeps({ isSimulationSettling: () => true, getGestureGeneration: () => generation });
      frameNodeSetWhenReady(["a"], deps, { onEnd });

      generation = 1;
      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS);
      expect(onEnd).toHaveBeenCalledTimes(1);
      expect(deps.frame).not.toHaveBeenCalled();
    });

    it("when a gesture drops the request during the settle debounce", () => {
      let busy = false;
      const onEnd = vi.fn();
      const deps = makeDeps({ isUserBusy: () => busy });
      frameNodeSetWhenReady(["a"], deps, { onEnd });

      busy = true;
      vi.advanceTimersByTime(FRAME_SETTLE_DEBOUNCE_MS);
      expect(onEnd).toHaveBeenCalledTimes(1);
      expect(deps.frame).not.toHaveBeenCalled();
    });

    it("when it gives up because positions never came", () => {
      const onEnd = vi.fn();
      frameNodeSetWhenReady(["a"], makeDeps({ hasPositions: () => false }), { onEnd });

      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * (MAX_POSITION_POLL_ATTEMPTS + 5));
      expect(onEnd).toHaveBeenCalledTimes(1);
    });

    it("when it gives up because the person never let go of the camera", () => {
      const onEnd = vi.fn();
      frameNodeSetWhenReady(["a"], makeDeps({ isUserBusy: () => true }), { onEnd });

      vi.advanceTimersByTime(POSITION_POLL_INTERVAL_MS * (MAX_POSITION_POLL_ATTEMPTS + 5));
      expect(onEnd).toHaveBeenCalledTimes(1);
    });
  });
});
