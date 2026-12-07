// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useDebouncedAbortable } from "./useDebouncedAbortable";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useDebouncedAbortable", () => {
  it("runs onDisabled synchronously and never fires run when disabled", () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const onDisabled = vi.fn();
    renderHook(() => useDebouncedAbortable(false, run, onDisabled, ["a"]));

    expect(onDisabled).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(500));
    expect(run).not.toHaveBeenCalled();
  });

  it("waits for the delay before running, then passes a live signal", () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const onStart = vi.fn();
    renderHook(() =>
      useDebouncedAbortable(true, run, vi.fn(), ["a"], { onStart }),
    );

    // onStart is synchronous; run is debounced.
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(249));
    expect(run).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(run).toHaveBeenCalledTimes(1);
    const signal = run.mock.calls[0][0] as AbortSignal;
    expect(signal.aborted).toBe(false);
  });

  it("aborts the in-flight signal and clears the pending timer when deps change", () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const { rerender } = renderHook(
      ({ dep }: { dep: string }) =>
        useDebouncedAbortable(true, run, vi.fn(), [dep]),
      { initialProps: { dep: "a" } },
    );

    // Change deps before the first debounce elapses: the pending timer must be
    // cleared (no stale run) and a fresh one scheduled.
    act(() => vi.advanceTimersByTime(100));
    rerender({ dep: "b" });
    act(() => vi.advanceTimersByTime(250));
    expect(run).toHaveBeenCalledTimes(1);

    // Let the "b" run fire, then rerender: its signal must be aborted.
    const firstSignal = run.mock.calls[0][0] as AbortSignal;
    expect(firstSignal.aborted).toBe(false);
    rerender({ dep: "c" });
    expect(firstSignal.aborted).toBe(true);
  });

  it("aborts on unmount", () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const { unmount } = renderHook(() =>
      useDebouncedAbortable(true, run, vi.fn(), ["a"]),
    );
    act(() => vi.advanceTimersByTime(250));
    const signal = run.mock.calls[0][0] as AbortSignal;
    unmount();
    expect(signal.aborted).toBe(true);
  });

  it("honors a custom delay", () => {
    vi.useFakeTimers();
    const run = vi.fn();
    renderHook(() =>
      useDebouncedAbortable(true, run, vi.fn(), ["a"], { delay: 500 }),
    );
    act(() => vi.advanceTimersByTime(499));
    expect(run).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(run).toHaveBeenCalledTimes(1);
  });
});
