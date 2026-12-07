import { useEffect } from "react";
import type { Vector3Like } from "three";

import {
  projectSemanticSinksOntoFrame,
  snapshotSemanticSinkPositions,
} from "@/features/scene/ui/semanticSinkInteractions";
import { useSimulationConfigStore } from "@/shared/store";

/** Projects sink positions onto the active frame (the plane constraint flattens nodes,
 *  not sinks). Snapshots each sink's pre-flatten original on null→frame and re-projects
 *  from that original on every later change, so projections never compound. */
export const useSinkFrameProjection = (): void => {
  useEffect(() => {
    let lastFrame = useSimulationConfigStore.getState().projectionFrame;
    // Non-null means a 2D episode is open; holds each sink's original pre-flatten
    // position, captured once and retained until 3D.
    let episodeOriginals: Map<string, Vector3Like> | null = null;

    return useSimulationConfigStore.subscribe((state) => {
      const frame = state.projectionFrame;
      // Only act when the frame reference actually changed (store notifies on every change).
      if (frame === lastFrame) return;
      const prevFrame = lastFrame;
      lastFrame = frame;

      if (!frame) {
        // 3D re-entry: discard the snapshot, no restore.
        episodeOriginals = null;
        return;
      }

      if (!prevFrame) {
        // Episode opens: snapshot originals once, before anything projects.
        episodeOriginals = snapshotSemanticSinkPositions();
      }

      // Re-project from the retained originals onto the current frame.
      if (episodeOriginals) {
        projectSemanticSinksOntoFrame(frame, episodeOriginals);
      }
    });
  }, []);
};
