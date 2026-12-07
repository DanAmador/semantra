import type { QuerySequence } from "@/entities/query/model/querySequence";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import {
  captureBlockStatsNow,
  scheduleBlockStatsCapture,
} from "@/features/scene/sequence/blockStatsCapture";
import { goToBlock, type BlockReconcileResult } from "@/features/scene/sequence/sequencePlayer";
import { stopPlayback } from "@/features/scene/sequence/timelinePlayback";

/**
 * Move the timeline to block `index`: position it, reconcile the scene, then
 * record what the visit found. The ONE implementation for everything that moves
 * the timeline (a Timeline Panel tile click, a tour beat).
 *
 * The tour used to call `goToBlock` directly and skip the bookkeeping, so its
 * tiles never learned their failures and only got counts if the beat happened
 * to move the graph (the stats capture otherwise re-arms on structural change
 * alone). A tour whose beats all declared the same queries therefore showed
 * "not yet visited" on blocks the visitor had just sat through.
 *
 * A superseded run records nothing: its findings describe a block the visitor
 * already left.
 */
export const visitBlock = async (
  sequence: QuerySequence,
  index: number,
  options: { flight?: boolean; fromPlayback?: boolean } = {},
): Promise<BlockReconcileResult> => {
  // A step by hand (`[`, `]`, a click, a tour beat) ends Play; only Play's own steps keep it going.
  if (!options.fromPlayback) stopPlayback();
  useSequenceStore.getState().setCurrentBlockIndex(index);
  const result = await goToBlock(sequence, index, { flight: options.flight });
  if (result.superseded) return result;

  const block = sequence.blocks[index];
  if (block) {
    useSequenceStore.getState().setBlockFailures(block.id, result.failedHandles);
    // Recorded NOW, for THIS block. The debounce alone records for whichever
    // block is current when it fires, which is the next one if the visitor
    // moved on quickly.
    captureBlockStatsNow(block.id);
  }
  // Still re-armed, so structural changes that land after the await refresh
  // the counts once the scene is quiet.
  scheduleBlockStatsCapture();
  return result;
};
