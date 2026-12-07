import { useGraphStore } from "@/entities/brain/store";
import { deriveBlockStats } from "@/entities/query/model/blockStats";
import { activeSequenceOf, useSequenceStore } from "@/entities/query/store/sequenceStore";
import {
  cancelScheduled,
  schedule,
  type TimerHandle,
} from "@/shared/lib/deterministicClock";

/**
 * A materialization arrives as a burst of structural changes, so the capture waits
 * for quiet rather than firing per event. Goes through the injectable clock so the
 * debounce is deterministic under test.
 */
export const SETTLE_DEBOUNCE_MS = 400;

let pending: TimerHandle | null = null;

/**
 * Record the scene's counts for ONE named block, right now.
 *
 * The debounced capture below records for whichever block is current when it
 * FIRES, so a visitor who moved on within `SETTLE_DEBOUNCE_MS` of a block
 * settling left that block's tile reading "not yet visited", and the next
 * block briefly got counts from mid-reconcile. `visitBlock` calls this the
 * moment its own reconcile settles, for its own block id.
 */
export const captureBlockStatsNow = (blockId: string): void => {
  useSequenceStore
    .getState()
    .setBlockStats(blockId, deriveBlockStats(useGraphStore.getState().brain.getCounts()));
};

const captureNow = (): void => {
  pending = null;
  const state = useSequenceStore.getState();
  const index = state.currentBlockIndex;
  if (index === null) return;
  const block = activeSequenceOf(state)?.blocks[index];
  if (!block) return;
  captureBlockStatsNow(block.id);
};

/** Re-arm the settle capture for whichever block is currently positioned. */
export const scheduleBlockStatsCapture = (): void => {
  if (pending !== null) cancelScheduled(pending);
  pending = schedule(captureNow, SETTLE_DEBOUNCE_MS);
};

/** Test-only: drop a pending capture so cases do not bleed into each other. */
export const __cancelPendingCaptureForTest = (): void => {
  if (pending !== null) cancelScheduled(pending);
  pending = null;
};
