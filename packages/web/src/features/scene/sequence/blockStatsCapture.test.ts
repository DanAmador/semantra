import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { __setClockForTest, __resetClockForTest } from "@/shared/lib/deterministicClock";

const counts = { nodeCountsByKind: { human: 3 }, linkCountsByKind: { bornIn: 2 } };
vi.mock("@/entities/brain/store", () => ({
  useGraphStore: { getState: () => ({ brain: { getCounts: () => counts } }) },
}));

const {
  SETTLE_DEBOUNCE_MS,
  captureBlockStatsNow,
  scheduleBlockStatsCapture,
  __cancelPendingCaptureForTest,
} = await import("./blockStatsCapture");

let pending: Array<{ fn: () => void; delay: number }> = [];
let cancelled: number[] = [];

describe("blockStatsCapture", () => {
  beforeEach(() => {
    pending = [];
    cancelled = [];
    __setClockForTest({
      schedule: (fn, delay) => {
        pending.push({ fn, delay });
        return pending.length as never;
      },
      cancel: (handle) => {
        cancelled.push(handle as unknown as number);
        pending[(handle as unknown as number) - 1] = { fn: () => {}, delay: 0 };
      },
    });
    useSequenceStore.getState().clear();
    useSequenceStore.getState().appendBlock({ id: "b1", enables: ["a"] });
  });

  afterEach(() => {
    __cancelPendingCaptureForTest();
    __resetClockForTest();
  });

  it("captures stats for the current block once the scene settles", () => {
    scheduleBlockStatsCapture();
    expect(pending[0]!.delay).toBe(SETTLE_DEBOUNCE_MS);
    pending[0]!.fn();
    expect(useSequenceStore.getState().statsByBlockId.b1).toEqual({
      nodes: 3,
      edges: 2,
      kinds: [{ kind: "human", count: 3 }],
    });
  });

  it("coalesces a burst into a single capture", () => {
    scheduleBlockStatsCapture();
    scheduleBlockStatsCapture();
    scheduleBlockStatsCapture();
    // Each call cancels the previous handle, so of three schedules only the last
    // still carries a live callback. A materialization arrives as a burst; the
    // scene should be measured once, when it stops moving.
    expect(cancelled).toEqual([1, 2]);
    expect(pending).toHaveLength(3);
  });

  it("records nothing when no block is current", () => {
    useSequenceStore.getState().setCurrentBlockIndex(null);
    scheduleBlockStatsCapture();
    pending[0]!.fn();
    expect(useSequenceStore.getState().statsByBlockId).toEqual({});
  });

  // Review M6. The debounce records for whichever block is current when it
  // FIRES, so leaving a block within 400ms of it settling left its tile reading
  // "not yet visited". A settled visit records for ITS block, immediately.
  it("records a named block's stats immediately, whatever is current", () => {
    useSequenceStore.getState().appendBlock({ id: "b2", enables: ["b"] });
    expect(useSequenceStore.getState().currentBlockIndex).toBe(1);

    captureBlockStatsNow("b1");

    expect(useSequenceStore.getState().statsByBlockId.b1).toEqual({
      nodes: 3,
      edges: 2,
      kinds: [{ kind: "human", count: 3 }],
    });
    expect(useSequenceStore.getState().statsByBlockId.b2).toBeUndefined();
    expect(pending).toHaveLength(0);
  });
});
