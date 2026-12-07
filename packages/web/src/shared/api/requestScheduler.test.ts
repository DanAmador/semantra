import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as backoffGate from "./backoffGate";
import {
  __resetRandomForTest,
  __resetSchedulerForTest,
  __setRandomForTest,
  acquire,
  configureHost,
} from "./requestScheduler";

/**
 * The scheduler is a module-scope singleton reset via {@link __resetSchedulerForTest}
 * before each test. Timing uses `vi.useFakeTimers()` (also mocks `Date.now()`); jitter
 * is made deterministic with {@link __setRandomForTest}.
 */

const HOST = "example.test";

/** Resolve a promise on the microtask queue so `.then` callbacks run. */
const flush = () => Promise.resolve();

describe("requestScheduler", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    __resetSchedulerForTest();
    backoffGate.clearBackoffGateForTest();
    __setRandomForTest(() => 0);
  });

  afterEach(() => {
    __resetSchedulerForTest();
    backoffGate.clearBackoffGateForTest();
    __resetRandomForTest();
    vi.useRealTimers();
  });

  it("caps concurrency: the 2nd acquire waits until the 1st releases", async () => {
    configureHost(HOST, { concurrency: 1, minIntervalMs: 0, jitterMs: 0 });

    const releaseA = await acquire(HOST);

    let bStarted = false;
    const bPromise = acquire(HOST).then((release) => {
      bStarted = true;
      return release;
    });

    await flush();
    expect(bStarted).toBe(false); // slot occupied by A

    releaseA();
    await flush();
    expect(bStarted).toBe(true); // A's release woke B

    (await bPromise)();
  });

  it("release wakes exactly one FIFO waiter", async () => {
    configureHost(HOST, { concurrency: 1, minIntervalMs: 0, jitterMs: 0 });

    const releaseA = await acquire(HOST);
    const order: string[] = [];
    const b = acquire(HOST).then((r) => {
      order.push("B");
      return r;
    });
    const c = acquire(HOST).then((r) => {
      order.push("C");
      return r;
    });

    await flush();
    expect(order).toEqual([]); // both blocked

    releaseA();
    await flush();
    expect(order).toEqual(["B"]); // exactly one slot freed → first FIFO waiter

    (await b)();
    await flush();
    expect(order).toEqual(["B", "C"]);
    (await c)();
  });

  it("enforces a minimum interval between successive starts", async () => {
    configureHost(HOST, { concurrency: 2, minIntervalMs: 500, jitterMs: 0 });

    const releaseA = await acquire(HOST); // starts immediately (first ever)

    let bStarted = false;
    void acquire(HOST).then(() => {
      bStarted = true;
    });

    await vi.advanceTimersByTimeAsync(499);
    expect(bStarted).toBe(false); // still within the 500ms interval

    await vi.advanceTimersByTimeAsync(1);
    expect(bStarted).toBe(true); // interval elapsed

    releaseA();
  });

  it("waits out an active backoffGate cooldown, then starts", async () => {
    configureHost(HOST, { concurrency: 2, minIntervalMs: 0, jitterMs: 0 });
    backoffGate.report(HOST, 1000, "429");

    let started = false;
    void acquire(HOST).then(() => {
      started = true;
    });

    await vi.advanceTimersByTimeAsync(999);
    expect(started).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(started).toBe(true);
  });

  it("a cooldown reported WHILE a waiter is queued still delays it (herd stays blocked)", async () => {
    configureHost(HOST, { concurrency: 1, minIntervalMs: 0, jitterMs: 0 });

    const releaseA = await acquire(HOST); // holds the only slot

    let bStarted = false;
    void acquire(HOST).then(() => {
      bStarted = true;
    });

    // A sibling's 429 lands mid-queue: cooldown reported before B could start.
    backoffGate.report(HOST, 1000, "429");
    releaseA(); // frees the slot, but the fresh cooldown must still block B

    await vi.advanceTimersByTimeAsync(999);
    expect(bStarted).toBe(false); // cooldown re-checked at start attempt → blocked

    await vi.advanceTimersByTimeAsync(1);
    expect(bStarted).toBe(true);
  });

  it("jitters starts so queued waiters de-sync (distinct ticks)", async () => {
    // Fixed non-zero rng → deterministic jitter of 0.5 * 200 = 100ms.
    __setRandomForTest(() => 0.5);
    configureHost(HOST, { concurrency: 2, minIntervalMs: 0, jitterMs: 200 });

    const startTimes: number[] = [];
    const releaseA = await acquire(HOST);
    startTimes.push(Date.now());

    void acquire(HOST).then(() => {
      startTimes.push(Date.now());
    });

    await vi.advanceTimersByTimeAsync(99);
    expect(startTimes).toHaveLength(1); // B still within the jittered interval

    await vi.advanceTimersByTimeAsync(1);
    expect(startTimes).toHaveLength(2);
    // B started ~100ms (the jitter) after A — distinct ticks, not simultaneous.
    expect(startTimes[1] - startTimes[0]).toBe(100);

    releaseA();
  });

  it("aborting a queued waiter rejects with AbortError and leaks no slot or timer", async () => {
    configureHost(HOST, { concurrency: 1, minIntervalMs: 0, jitterMs: 0 });

    const releaseA = await acquire(HOST); // holds the slot so B queues
    const controller = new AbortController();
    const bPromise = acquire(HOST, controller.signal);
    const bRejection = bPromise.catch((err: unknown) => err);

    controller.abort();
    const error = await bRejection;
    expect((error as { name?: string }).name).toBe("AbortError");

    // Nothing leaked: releasing A frees the slot for a fresh acquire, and no
    // stray timer fires. Advancing time must not throw or resolve a ghost.
    releaseA();
    const releaseC = await acquire(HOST);
    expect(releaseC).toBeTypeOf("function");
    await vi.advanceTimersByTimeAsync(10_000);
    releaseC();
  });

  it("rejects immediately when the signal is already aborted", async () => {
    configureHost(HOST, { concurrency: 1, minIntervalMs: 0, jitterMs: 0 });
    const controller = new AbortController();
    controller.abort();

    await expect(acquire(HOST, controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("an unconfigured host is a pure no-op: acquire resolves immediately, unbounded", async () => {
    // No configureHost → default { concurrency: Infinity, minIntervalMs: 0, jitterMs: 0 }.
    const releases = await Promise.all(
      Array.from({ length: 5 }, () => acquire("unconfigured.test"))
    );
    expect(releases).toHaveLength(5); // all cleared without waiting
    releases.forEach((release) => release());
  });
});
