import { fitCameraToGraph } from "@/features/scene/camera/fitCameraToGraph";
import { claimFrameRequest } from "@/features/scene/camera/resultFraming";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";

/**
 * A shared link's first look is the whole graph. The restore re-runs the sharer's queries one by
 * one, and each result framed its own nodes: the last one to settle (a selection, a Group) won,
 * so a visitor landed zoomed on part of the graph with the rest off screen. This claims the
 * camera after the last of them, once the layout has settled, for Fit's frame of everything.
 * A gesture by the visitor before then cancels it. Returns the canceller.
 */
export const frameWholeGraphForSharedLanding = (): (() => void) => {
  let cancelFrame: (() => void) | null = null;
  const claim = (): boolean => {
    const ids = Array.from(useSimulationStore.getState().nodeLookup.keys());
    if (ids.length === 0) return false;
    cancelFrame = claimFrameRequest(ids, () => {
      fitCameraToGraph(null, { force: true });
    });
    return true;
  };
  if (claim()) return () => cancelFrame?.();
  // The restore resolves before its nodes reach the simulation: claim once they do.
  const unsubscribe = useSimulationStore.subscribe((state) => {
    if (state.nodeLookup.size === 0) return;
    unsubscribe();
    claim();
  });
  return () => {
    unsubscribe();
    cancelFrame?.();
  };
};
