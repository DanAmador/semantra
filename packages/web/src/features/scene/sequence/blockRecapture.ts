import { freezeLiveGrouping } from "@/entities/query/command/groupingCommands";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { captureBlock, type QueryBlock } from "@/entities/query/model/querySequence";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { withRecordingFenced } from "@/features/interaction/state/recordingFence";

interface CaptureOptions {
  label?: (queries: readonly NamedQuery[]) => string | undefined;
}

/**
 * What a capture records: the Scene's capturable queries, and the live Group by's frozen copy
 * when the Group by is on (scene-chrome R24, CR8; none when it is off, so the Block leaves the
 * Group by alone when visited). The ONE place the copy is added, shared by Capture and Update
 * block so the two never record different sets. Minting the copy (or refreshing a reused one's
 * colours) is a store write, so it runs before the queries are read, and it is fenced out of
 * undo: Cmd+Z after Capture must not take the copy the Block names.
 */
export const captureBlockFromScene = (options: CaptureOptions = {}): QueryBlock => {
  const copy = withRecordingFenced(freezeLiveGrouping);
  const queries = useNamedQueryStore.getState().queries;
  return captureBlock(queries, {
    ...(options.label ? { label: options.label(queries) } : {}),
    extraHandles: copy ? [copy.handle] : [],
  });
};

/**
 * Fold the live query state into an existing block.
 *
 * ONE implementation, shared by the Timeline Panel's tile menu and its drift banner. Two copies
 * would each have to re-derive the capture filter, and a divergence there is invisible: the block would simply
 * record a slightly different set than the drift indicator compared against,
 * so "Update block" would leave the block still reading as drifted.
 *
 * Editorial only. Deliberately does NOT touch `currentBlockIndex` and never
 * calls `goToBlock`: recapturing describes the scene you already have, it does
 * not reconcile the scene to anything.
 */
export const recaptureBlockFromScene = (blockId: string): void => {
  const { enables } = captureBlockFromScene();
  useSequenceStore.getState().recaptureBlock(blockId, enables);
};
