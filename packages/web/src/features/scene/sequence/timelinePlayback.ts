import { create } from "zustand";

import { visitBlock } from "./visitBlock";

import { activeSequenceOf, useSequenceStore } from "@/entities/query/store/sequenceStore";
import { prefersReducedMotion } from "@/shared/lib/motion";
import { clearTimeout, setTimeout } from "@/shared/lib/timers";

export type PlaybackSpeed = "slow" | "normal" | "fast";

/** Milliseconds between one step landing and the next. */
export const PLAYBACK_INTERVAL_MS: Record<PlaybackSpeed, number> = { slow: 2400, normal: 1200, fast: 500 };

interface PlaybackState {
  playing: boolean;
  speed: PlaybackSpeed;
}

/** Not persisted: Play is a moment of the session, never a part of the Workspace. */
export const usePlaybackStore = create<PlaybackState>(() => ({ playing: false, speed: "normal" }));

let timer: ReturnType<typeof setTimeout> | undefined;
let unwatch: (() => void) | undefined;

/** Ends Play. Safe to call when it is not playing. */
export const stopPlayback = (): void => {
  clearTimeout(timer);
  timer = undefined;
  unwatch?.();
  unwatch = undefined;
  if (usePlaybackStore.getState().playing) usePlaybackStore.setState({ playing: false });
};

export const setPlaybackSpeed = (speed: PlaybackSpeed): void => usePlaybackStore.setState({ speed });

/** What a capture or an edit changes: which steps there are, in what order, under what names. */
const stepsSignature = (): string => {
  const { sequences, activeSequenceId } = useSequenceStore.getState();
  const sequence = activeSequenceOf({ sequences, activeSequenceId });
  return `${sequence?.id}|${sequence?.blocks.map((block) => `${block.id}:${block.label ?? ""}`).join(",")}`;
};

/**
 * Plays the active sequence from the current step (from the first when none, or at the last), one
 * step per interval, through `visitBlock`: queries stay the one lever. Stops on the last step, on a
 * step by hand (`visitBlock` without `fromPlayback`), on a capture or edit, and on `stopPlayback`.
 */
export const startPlayback = (): void => {
  const { sequences, activeSequenceId, currentBlockIndex } = useSequenceStore.getState();
  const sequence = activeSequenceOf({ sequences, activeSequenceId });
  if (!sequence || sequence.blocks.length < 2) return;
  stopPlayback();
  usePlaybackStore.setState({ playing: true });
  const signature = stepsSignature();
  unwatch = useSequenceStore.subscribe(() => {
    if (stepsSignature() !== signature) stopPlayback();
  });

  const last = sequence.blocks.length - 1;
  const step = async (index: number): Promise<void> => {
    if (!usePlaybackStore.getState().playing) return;
    await visitBlock(sequence, index, { fromPlayback: true, flight: !prefersReducedMotion() });
    if (!usePlaybackStore.getState().playing) return;
    if (index >= last) {
      stopPlayback();
      return;
    }
    timer = setTimeout(() => void step(index + 1), PLAYBACK_INTERVAL_MS[usePlaybackStore.getState().speed]);
  };
  const from = currentBlockIndex === null || currentBlockIndex >= last ? 0 : currentBlockIndex + 1;
  void step(from);
};
