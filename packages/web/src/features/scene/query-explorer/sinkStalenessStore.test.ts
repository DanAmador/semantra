import { beforeEach, describe, expect, it, vi } from "vitest";

import { useSinkStalenessStore } from "./sinkStalenessStore";

describe("sinkStalenessStore (J4)", () => {
  beforeEach(() => {
    useSinkStalenessStore.getState().clear();
  });

  it("starts empty", () => {
    expect(useSinkStalenessStore.getState().pendingCount).toBe(0);
    expect(useSinkStalenessStore.getState().flush).toBeNull();
  });

  it("setPending records the count and flush callback", () => {
    const flush = vi.fn();
    useSinkStalenessStore.getState().setPending(3, flush);
    expect(useSinkStalenessStore.getState().pendingCount).toBe(3);
    expect(useSinkStalenessStore.getState().flush).toBe(flush);
  });

  it("clear resets count to 0 and drops the flush callback", () => {
    useSinkStalenessStore.getState().setPending(5, vi.fn());
    useSinkStalenessStore.getState().clear();
    expect(useSinkStalenessStore.getState().pendingCount).toBe(0);
    expect(useSinkStalenessStore.getState().flush).toBeNull();
  });

  it("absorb counts the re-reads in flight, and its release tells the sinks to score the Scene as it is", () => {
    const store = useSinkStalenessStore;
    const epoch = store.getState().settledEpoch;
    const releaseA = store.getState().absorb();
    const releaseB = store.getState().absorb();
    expect(store.getState().absorbing).toBe(2);
    releaseA();
    releaseA();
    expect(store.getState().absorbing).toBe(1);
    releaseB();
    expect(store.getState().absorbing).toBe(0);
    expect(store.getState().settledEpoch).toBe(epoch + 2);
  });

  it("absorb leaves what was already pending", () => {
    useSinkStalenessStore.getState().setPending(5, vi.fn());
    useSinkStalenessStore.getState().absorb()();
    expect(useSinkStalenessStore.getState().pendingCount).toBe(5);
  });
});

