import { afterEach, describe, expect, it, vi } from "vitest";

import { clearInterval, clearTimeout, setInterval, setTimeout } from "./timers";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("timers", () => {
  it("run, and can be stopped, on a test's fake timers", () => {
    vi.useFakeTimers();
    const ran: string[] = [];
    setTimeout(() => ran.push("once"), 10);
    clearTimeout(setTimeout(() => ran.push("stopped"), 10));
    const beat = setInterval(() => ran.push("beat"), 10);
    vi.advanceTimersByTime(20);
    clearInterval(beat);
    vi.advanceTimersByTime(100);
    expect(ran).toEqual(["once", "beat", "beat"]);
  });

  it("belong to the page's window where there is one", () => {
    const page = { setTimeout: vi.fn(() => 7), clearTimeout: vi.fn() };
    vi.stubGlobal("window", page);
    vi.stubGlobal("self", page);
    const timer = setTimeout(() => undefined, 5);
    clearTimeout(timer);
    expect(page.setTimeout).toHaveBeenCalledWith(expect.any(Function), 5);
    expect(page.clearTimeout).toHaveBeenCalledWith(7);
  });

  it("belong to the Worker where there is no window", () => {
    const worker = { setInterval: vi.fn(() => 3) };
    vi.stubGlobal("window", undefined);
    vi.stubGlobal("self", worker);
    expect(setInterval(() => undefined, 9)).toBe(3);
    expect(worker.setInterval).toHaveBeenCalledWith(expect.any(Function), 9);
  });
});
