import { isGroupingQuery } from "@/entities/query/model/liveGrouping";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { isSystemQuery } from "@/entities/query/model/queryOrigin";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { selectHasActiveSequence, useSequenceStore } from "@/entities/query/store/sequenceStore";
import { openPanel } from "@/features/scene/dock/panelCommands";
import { captureLabel } from "@/features/scene/sequence/blockNaming";
import { captureBlockFromScene } from "@/features/scene/sequence/blockRecapture";
import { scheduleBlockStatsCapture } from "@/features/scene/sequence/blockStatsCapture";
import { useTourStore } from "@/features/tour/tourStore";

/** Visible copy, so no em dashes. */
export const CAPTURE_LABEL = "Capture block";
export const CAPTURE_BUSY_LABEL = "Capture block. Unavailable while the tour is loading the scene.";
const CAPTURE_READY_TITLE = "Capture block: save the Scene's queries as a step of your timeline";
const CAPTURE_NOTHING_TITLE = "Capture block. Add a query to the Scene first";

/**
 * Whether the Scene has anything to capture: a query the person made. An empty Scene, or one
 * that holds only a Dataset, has none, and Capture there asks about a step nobody can take. A
 * frozen copy of the Group by is no query of theirs to capture (R24): it goes into a Block only
 * as the live Group by's stand-in.
 */
export const hasCapturableQueries = (queries: readonly NamedQuery[]): boolean =>
  queries.some((query) => !isSystemQuery(query) && !isGroupingQuery(query));

/**
 * Whether Capture can run now, and what its button says: the View menu's and the Timeline Panel's,
 * one rule so the two never drift. Disabled with nothing to capture and while a
 * tour beat reconciles the Scene, which a capture would record half done. `label` is the accessible
 * name that says why while the tour holds it.
 */
export const useCaptureState = (): { disabled: boolean; title: string; label: string } => {
  const capturable = useNamedQueryStore((state) => hasCapturableQueries(state.queries));
  const reconciling = useTourStore((state) => state.reconciling);
  return {
    disabled: reconciling || !capturable,
    title: reconciling ? CAPTURE_BUSY_LABEL : capturable ? CAPTURE_READY_TITLE : CAPTURE_NOTHING_TITLE,
    label: reconciling ? CAPTURE_BUSY_LABEL : CAPTURE_LABEL,
  };
};

/**
 * Capture: a new block of the enabled, serializable, user-authored queries, inserted right after
 * the current block and made current (`appendBlock`). It never overwrites (that is "Update
 * block", in a tile's menu), and with no active sequence it creates one. Named after the newest
 * query in the Scene, else the tile falls back to "Block N". Read imperatively, so a click sees
 * the store as it is now. Shared by the View menu's Capture and the Timeline Panel's.
 * The first one opens the Timeline Panel.
 */
export const captureSceneBlock = (): void => {
  // The first step starts a Timeline: show it (scene-ux R11). Later captures leave the Panels alone.
  const startsTimeline = !selectHasActiveSequence(useSequenceStore.getState());
  useSequenceStore.getState().appendBlock(captureBlockFromScene({ label: captureLabel }));
  scheduleBlockStatsCapture();
  if (startsTimeline) openPanel("timeline", { unfold: false });
};
