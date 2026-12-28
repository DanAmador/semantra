import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetNowForTest,
  __setNowForTest,
  clearBackoffGateForTest,
  getState,
  report,
  subscribe,
  waitFor,
} from "./backoffGate";

/**
 * Fully controllable clock so cooldown timing is deterministic. `waitFor` still uses
 * a real `setTimeout`, so tests needing the wait to elapse also advance real time.
 */
let currentNow = 0;
const advance = (ms: number): void => {
  currentNow += ms;
};

const HOST = "query.wikidata.org";

describe("backoffGate", () => {
  beforeEach(() => {
    currentNow = 1_000_000;
    __setNowForTest(() => currentNow);
    clearBackoffGateForTest();
  });

  afterEach(() => {
    __resetNowForTest();
    clearBackoffGateForTest();
  });

  it("parks two concurrent waiters ('two sinks') until the clock passes the cooldown", async () => {
    // waitFor's remaining-ms wait rides a real setTimeout, so drive it with fake
    // timers while keeping the injected clock in lockstep.
    vi.useFakeTimers();
    try {
      report(HOST, 5000, "429");

      let firstResolved = false;
      let secondResolved = false;
      const first = waitFor(HOST).then(() => {
        firstResolved = true;
      });
      const second = waitFor(HOST).then(() => {
        secondResolved = true;
      });

      // Both waiters parked on a setTimeout(5000); nothing has resolved yet.
      await vi.advanceTimersByTimeAsync(4999);
      expect(firstResolved).toBe(false);
      expect(secondResolved).toBe(false);

      // Cross the cooldown boundary: advance both real timers and the injected clock.
      advance(5000);
      await vi.advanceTimersByTimeAsync(1);
      await first;
      await second;
      expect(firstResolved).toBe(true);
      expect(secondResolved).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("resolves immediately when the host is already clear", async () => {
    // No report → clear. Should resolve without needing any timer to elapse.
    await expect(waitFor(HOST)).resolves.toBeUndefined();
  });

  it("rejects cleanly when the signal is already aborted", async () => {
    report(HOST, 5000, "429");
    const controller = new AbortController();
    controller.abort(new DOMException("aborted", "AbortError"));

    await expect(waitFor(HOST, controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("rejects cleanly when the signal aborts during the wait", async () => {
    report(HOST, 5000, "429");
    const controller = new AbortController();
    const pending = waitFor(HOST, controller.signal);

    controller.abort(new DOMException("aborted", "AbortError"));

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });

  it("getState reports reason + untilTs while cooling, null once the clock passes untilTs", () => {
    const startTs = currentNow;
    report(HOST, 3000, "429");

    const state = getState(HOST);
    expect(state).not.toBeNull();
    expect(state?.reason).toBe("429");
    expect(state?.untilTs).toBe(startTs + 3000);

    // Still cooling one ms before expiry.
    advance(2999);
    expect(getState(HOST)).not.toBeNull();

    // At/after untilTs → clear.
    advance(1);
    expect(getState(HOST)).toBeNull();
  });

  it("does not shorten a longer active cooldown when a shorter one is reported", () => {
    const startTs = currentNow;
    report(HOST, 8000, "429");
    // A shorter report arrives while the longer cooldown is still active.
    report(HOST, 1000, "503");

    expect(getState(HOST)?.untilTs).toBe(startTs + 8000);
    expect(getState(HOST)?.reason).toBe("429");
  });

  it("extends the cooldown when a later one is reported", () => {
    const startTs = currentNow;
    report(HOST, 2000, "429");
    report(HOST, 6000, "503");

    expect(getState(HOST)?.untilTs).toBe(startTs + 6000);
    expect(getState(HOST)?.reason).toBe("503");
  });

  it("keys cooldowns per host — one host's cooldown does not affect another", () => {
    report("host-a", 5000, "429");
    expect(getState("host-a")).not.toBeNull();
    expect(getState("host-b")).toBeNull();
  });

  it("notifies subscribers on report and returns a working unsubscribe", () => {
    let calls = 0;
    const unsubscribe = subscribe(() => {
      calls += 1;
    });

    report(HOST, 1000, "429");
    expect(calls).toBe(1);

    unsubscribe();
    report(HOST, 2000, "429");
    expect(calls).toBe(1);
  });

  it("still rejects a stopped wait with an AbortError, whatever reason it was stopped with", async () => {
    report(HOST, 5000, "429");
    for (const reason of [undefined, "the query was closed"]) {
      const stop = new AbortController();
      const wait = waitFor(HOST, stop.signal);
      stop.abort(reason);
      await expect(wait).rejects.toMatchObject({ name: "AbortError" });
      await expect(waitFor(HOST, stop.signal)).rejects.toMatchObject({ name: "AbortError" });
    }
  });
});
