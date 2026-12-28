import { liveGroupingLine } from "@/entities/query/command/groupingCommands";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { isNoteGroupsQuery } from "@/entities/query/model/noteGroups";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { frameArrival } from "@/features/scene/camera/arrivalFraming";
import { useSimulationStore } from "@/features/scene/graph/simulation/state/simulationStore";
import { useSceneObstructionsStore } from "@/features/shell/obstructions/sceneObstructions";
import { getHost } from "@/shared/host/currentHost";
import { clearTimeout, setTimeout } from "@/shared/lib/timers";

/** Quiet time after the last change of size or grouping before the graph is fitted. */
export const HOST_FIT_SETTLE_MS = 250;
/** A side that grew or shrank by this share is a different pane, not a nudge. */
export const BIG_RESIZE = 0.25;

/** The Grouping the Scene shows, as one string: the live Group by, and notes grouped by meaning. */
const groupingKey = (queries: readonly NamedQuery[]): string => {
  const live = liveGroupingLine(queries);
  const meaning = queries.filter((query) => isNoteGroupsQuery(query) && query.enabled);
  return JSON.stringify([live?.enabled ? live.producer : null, meaning.map((query) => query.producer)]);
};

/**
 * In a host's narrow pane (Obsidian), fits the graph again where the web app leaves the camera alone (ticket 319):
 * when the pane first shows it, when it is grouped and when the pane's size changes a lot, even if
 * the person had moved the camera, since what they framed is no longer what is on screen. Returns the unsubscribe.
 */
export const watchHostFit = (): (() => void) => {
  if (getHost().preferredLayout !== "thin") return () => {};
  let grouping = groupingKey(useNamedQueryStore.getState().queries);
  let size: { width: number; height: number } | null = null;
  let groupTimer: ReturnType<typeof setTimeout> | null = null;
  let sizeTimer: ReturnType<typeof setTimeout> | null = null;
  let cancelFollow: (() => void) | null = null;

  // The camera takes the whole graph and follows the layout until it settles, as for a graph that has just
  // arrived. A single fit would cut off such a follow and leave the frame of a layout still moving.
  const follow = () => {
    const ids = [...useSimulationStore.getState().nodeLookup.keys()];
    cancelFollow = frameArrival(ids, { datasetLoad: false, intoEmptyScene: true, fresh: true });
  };

  const stopGrouping = useNamedQueryStore.subscribe((state) => {
    const next = groupingKey(state.queries);
    if (next === grouping) return;
    grouping = next;
    if (groupTimer !== null) clearTimeout(groupTimer);
    groupTimer = setTimeout(() => {
      groupTimer = null;
      follow();
    }, HOST_FIT_SETTLE_MS);
  });

  const onSize = () => {
    const now = useSceneObstructionsStore.getState().obstructions;
    // A hidden pane measures nothing: it keeps the size it had.
    if (!now || !(now.width > 0) || !(now.height > 0)) return;
    const changed = (a: number, b: number) => Math.abs(a - b) / Math.min(a, b) >= BIG_RESIZE;
    // The first measure counts too: a pane opened again holds the graph already, and its camera is new.
    if (size && !changed(size.width, now.width) && !changed(size.height, now.height)) return;
    size = { width: now.width, height: now.height };
    if (sizeTimer !== null) clearTimeout(sizeTimer);
    sizeTimer = setTimeout(() => {
      sizeTimer = null;
      follow();
    }, HOST_FIT_SETTLE_MS);
  };
  onSize();
  const stopSize = useSceneObstructionsStore.subscribe(onSize);

  return () => {
    stopGrouping();
    stopSize();
    if (groupTimer !== null) clearTimeout(groupTimer);
    if (sizeTimer !== null) clearTimeout(sizeTimer);
    cancelFollow?.();
  };
};
