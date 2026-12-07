import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createCoalescer } from "./useCoalescedCallback";

describe("createCoalescer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Force the setTimeout fallback so timing is deterministic in the node env.
    vi.stubGlobal("requestAnimationFrame", undefined);
    vi.stubGlobal("cancelAnimationFrame", undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("collapses a burst of schedule() calls into a single trailing run", () => {
    const spy = vi.fn();
    const c = createCoalescer(() => spy);

    c.schedule();
    c.schedule();
    c.schedule();
    expect(spy).not.toHaveBeenCalled(); // nothing fires synchronously

    vi.runAllTimers();
    expect(spy).toHaveBeenCalledTimes(1); // one run for the whole burst
  });

  it("can be scheduled again after it has fired", () => {
    const spy = vi.fn();
    const c = createCoalescer(() => spy);

    c.schedule();
    vi.runAllTimers();
    c.schedule();
    vi.runAllTimers();

    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("runs the latest callback at fire time", () => {
    const first = vi.fn();
    const second = vi.fn();
    let current = first;
    const c = createCoalescer(() => current);

    c.schedule();
    current = second; // swapped before the frame fires
    vi.runAllTimers();

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("cancel() drops a pending run", () => {
    const spy = vi.fn();
    const c = createCoalescer(() => spy);

    c.schedule();
    c.cancel();
    vi.runAllTimers();

    expect(spy).not.toHaveBeenCalled();
  });
});
