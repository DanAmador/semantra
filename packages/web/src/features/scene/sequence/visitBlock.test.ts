import { beforeEach, describe, expect, it, vi } from "vitest";

import type { QuerySequence } from "@/entities/query/model/querySequence";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";

const { goToBlock, scheduleBlockStatsCapture, captureBlockStatsNow } = vi.hoisted(() => ({
  goToBlock: vi.fn(),
  scheduleBlockStatsCapture: vi.fn(),
  captureBlockStatsNow: vi.fn(),
}));
vi.mock("@/features/scene/sequence/sequencePlayer", () => ({ goToBlock }));
vi.mock("@/features/scene/sequence/blockStatsCapture", () => ({
  scheduleBlockStatsCapture,
  captureBlockStatsNow,
}));

const { visitBlock } = await import("./visitBlock");

const SEQ: QuerySequence = {
  id: "s1",
  title: "S",
  blocks: [
    { id: "b1", enables: ["a"] },
    { id: "b2", enables: ["a", "b"] },
  ],
};

const result = (extra: Partial<{ superseded: boolean; failedHandles: string[] }> = {}) => ({
  index: 1,
  superseded: false,
  missingHandles: [],
  failedHandles: [],
  ...extra,
});

describe("visitBlock", () => {
  beforeEach(() => {
    goToBlock.mockReset();
    scheduleBlockStatsCapture.mockReset();
    captureBlockStatsNow.mockReset();
    useSequenceStore.getState().setSequences([SEQ], "s1");
  });

  it("positions the timeline before the reconcile starts, so the UI names the block being loaded", async () => {
    let indexDuringReconcile: number | null = null;
    goToBlock.mockImplementation(async () => {
      indexDuringReconcile = useSequenceStore.getState().currentBlockIndex;
      return result();
    });

    await visitBlock(SEQ, 1);

    expect(goToBlock).toHaveBeenCalledWith(SEQ, 1, { flight: undefined });
    expect(indexDuringReconcile).toBe(1);
  });

  // Requirement: a visited block shows its own counts. A tour beat whose queries
  // were already on causes no structural change, so the graph-event re-arm never
  // fired and the tile read "not yet visited" after the visitor had seen it.
  it("schedules the stats capture for the visited block even when nothing structural changed", async () => {
    goToBlock.mockResolvedValue(result());
    await visitBlock(SEQ, 1);
    expect(scheduleBlockStatsCapture).toHaveBeenCalledTimes(1);
  });

  // Review M6: the debounce alone records for whichever block is current when
  // it fires, so a visitor who moved on within 400ms left this tile unvisited.
  it("records the visited block's stats at settle, by id, before re-arming the debounce", async () => {
    goToBlock.mockResolvedValue(result());
    await visitBlock(SEQ, 1);
    expect(captureBlockStatsNow).toHaveBeenCalledWith("b2");
  });

  it("records the handles that failed on the block it visited", async () => {
    goToBlock.mockResolvedValue(result({ failedHandles: ["b"] }));
    await visitBlock(SEQ, 1);
    expect(useSequenceStore.getState().failedHandlesByBlockId.b2).toEqual(["b"]);
  });

  it("records nothing for a run a newer visit superseded", async () => {
    goToBlock.mockResolvedValue(result({ superseded: true, failedHandles: ["b"] }));
    await visitBlock(SEQ, 1);
    expect(useSequenceStore.getState().failedHandlesByBlockId.b2).toBeUndefined();
    expect(scheduleBlockStatsCapture).not.toHaveBeenCalled();
    expect(captureBlockStatsNow).not.toHaveBeenCalled();
  });

  it("returns the reconcile result to the caller", async () => {
    goToBlock.mockResolvedValue(result({ failedHandles: ["b"] }));
    await expect(visitBlock(SEQ, 1)).resolves.toMatchObject({ failedHandles: ["b"] });
  });
});
