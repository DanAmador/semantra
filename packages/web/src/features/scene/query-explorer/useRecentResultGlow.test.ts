// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useRecentResultGlow } from "./useRecentResultGlow";

import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import { useRecentResultGlowStore } from "@/features/scene/derivation/recentResultGlowStore";

describe("useRecentResultGlow (producer-result choke point)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useRecentResultGlowStore.getState().clear();
    queryResultRegistry.clear();
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it("marks the union of a materialization burst's node ids, once", () => {
    const { unmount } = renderHook(() => useRecentResultGlow());

    queryResultRegistry.register({
      kind: "materialization",
      resultId: "r1",
      sourceId: "s",
      materializationId: "m1",
      nodeIds: new Set(["a", "b"]),
    });
    queryResultRegistry.register({
      kind: "materialization",
      resultId: "r2",
      sourceId: "s",
      materializationId: "m2",
      nodeIds: new Set(["c"]),
    });

    vi.advanceTimersByTime(300);
    expect(useRecentResultGlowStore.getState().nodeIds).toEqual(
      new Set(["a", "b", "c"])
    );
    unmount();
  });

  it("ignores pipeline records — those queries paint their own results", () => {
    const { unmount } = renderHook(() => useRecentResultGlow());

    queryResultRegistry.register({
      kind: "pipeline",
      resultId: "hl",
      nodeIds: new Set(["a"]),
    });

    vi.advanceTimersByTime(300);
    expect(useRecentResultGlowStore.getState().nodeIds.size).toBe(0);
    unmount();
  });

  it("does not re-mark stale ids on a remove() notification", () => {
    const { unmount } = renderHook(() => useRecentResultGlow());

    queryResultRegistry.register({
      kind: "materialization",
      resultId: "r1",
      sourceId: "s",
      materializationId: "m1",
      nodeIds: new Set(["a"]),
    });
    vi.advanceTimersByTime(300);
    useRecentResultGlowStore.getState().clear();

    // remove() notifies subscribers but registers nothing new.
    queryResultRegistry.remove("r1");
    vi.advanceTimersByTime(300);
    expect(useRecentResultGlowStore.getState().nodeIds.size).toBe(0);
    unmount();
  });
});
