import { activeSequenceOf, useSequenceStore } from "@/entities/query/store/sequenceStore";
import { blockTitle } from "@/features/scene/sequence/blockNaming";
import { usePlaybackStore } from "@/features/scene/sequence/timelinePlayback";

/**
 * While the Timeline plays, the current step's name, large and faint, behind the graph's labels.
 * Decoration only: no pointer events, hidden from assistive tech (the step has its own live title).
 *
 * ponytail: a DOM layer over the canvas at low opacity, not under it. The Scene paints an opaque
 * background, so a layer under it would never show; true "behind" needs a transparent scene background.
 */
export const PlayingStepName = () => {
  const playing = usePlaybackStore((s) => s.playing);
  const title = useSequenceStore((s) => {
    const block = s.currentBlockIndex === null ? undefined : activeSequenceOf(s)?.blocks[s.currentBlockIndex];
    return block && s.currentBlockIndex !== null ? blockTitle(block, s.currentBlockIndex) : "";
  });
  if (!playing || !title) return null;
  return (
    <div
      aria-hidden="true"
      data-testid="playing-step-name"
      className="pointer-events-none absolute inset-0 z-0 flex items-center justify-center overflow-hidden p-8 text-center text-[clamp(2.5rem,9vw,7rem)] font-semibold leading-none text-foreground opacity-[0.07]"
    >
      {title}
    </div>
  );
};
