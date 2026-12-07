import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  RECENT_RESULT_GLOW_TTL_MS,
  useRecentResultGlowStore,
} from "./recentResultGlowStore";

describe("recentResultGlowStore", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useRecentResultGlowStore.getState().clear();
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it("mark() exposes the ids, and they self-expire after the TTL", () => {
    useRecentResultGlowStore.getState().mark(["a", "b"]);
    expect(useRecentResultGlowStore.getState().nodeIds).toEqual(new Set(["a", "b"]));

    vi.advanceTimersByTime(RECENT_RESULT_GLOW_TTL_MS + 1);
    expect(useRecentResultGlowStore.getState().nodeIds.size).toBe(0);
  });

  it("a re-mark supersedes the previous set AND its expiry timer", () => {
    useRecentResultGlowStore.getState().mark(["a"]);
    vi.advanceTimersByTime(RECENT_RESULT_GLOW_TTL_MS - 100);
    useRecentResultGlowStore.getState().mark(["b"]);

    // The first mark's timer must not clear the second mark's ids.
    vi.advanceTimersByTime(200);
    expect(useRecentResultGlowStore.getState().nodeIds).toEqual(new Set(["b"]));

    vi.advanceTimersByTime(RECENT_RESULT_GLOW_TTL_MS);
    expect(useRecentResultGlowStore.getState().nodeIds.size).toBe(0);
  });

  it("clear() empties immediately and cancels the pending expiry", () => {
    useRecentResultGlowStore.getState().mark(["a"]);
    useRecentResultGlowStore.getState().clear();
    expect(useRecentResultGlowStore.getState().nodeIds.size).toBe(0);
    // No timer should fire later and clobber a subsequent mark.
    useRecentResultGlowStore.getState().mark(["c"]);
    vi.advanceTimersByTime(RECENT_RESULT_GLOW_TTL_MS - 100);
    expect(useRecentResultGlowStore.getState().nodeIds).toEqual(new Set(["c"]));
  });
});
