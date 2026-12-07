import { activeSequenceOf, useSequenceStore } from "@/entities/query/store/sequenceStore";
import { visitBlock } from "@/features/scene/sequence/visitBlock";

export type TimelineDirection = "previous" | "next";

/**
 * The `[` / `]` shortcuts (#59): step the active sequence's timeline one block
 * back or forward, through the same `visitBlock` seam the Timeline Panel's own tile
 * clicks use (position, reconcile, record stats/failures) — never `goToBlock`
 * directly, and never a scene write of our own (lane T owns
 * `features/scene/sequence/**`; this only calls its existing export).
 *
 * A no-op past either end or with no active sequence, mirroring
 * `sequenceStore.moveBlock`'s own "no-op at either end, not an error" rule.
 * With the timeline not yet positioned (`currentBlockIndex === null`),
 * "next" lands on the first block and "previous" is a no-op.
 */
export const goToAdjacentBlock = (direction: TimelineDirection): void => {
  const { sequences, activeSequenceId, currentBlockIndex } = useSequenceStore.getState();
  const sequence = activeSequenceOf({ sequences, activeSequenceId });
  if (!sequence || sequence.blocks.length === 0) return;

  const current = currentBlockIndex ?? -1;
  const targetIndex = direction === "previous" ? current - 1 : current + 1;
  if (targetIndex < 0 || targetIndex >= sequence.blocks.length) return;

  void visitBlock(sequence, targetIndex);
};
