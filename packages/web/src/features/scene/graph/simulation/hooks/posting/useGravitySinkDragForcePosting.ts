import { useEffect } from "react";

import { getForceSpecParams } from "@/features/scene/graph/simulation/domain/forceSpecAccessors";
import { useSimulationConfigStore } from "@/shared/store";
import type { ForceSink } from "@/shared/types/simulation";

/** Re-applies forces in real time while a sink is dragged; subscribes outside React's
 *  render cycle and de-dupes on position so it only fires when a sink actually moved. */
export const useGravitySinkDragForcePosting = (applyForces: () => void): void => {
  useEffect(() => {
    let lastHandledPositionKey = "";
    return useSimulationConfigStore.subscribe((state) => {
      if (state.isGravitySinkDragActive) {
        const semanticSinks =
          getForceSpecParams<{ sinks?: ForceSink[] }>(
            state.forceSpecs,
            "semanticSinks",
          )?.sinks ?? [];
        const gravitySinks =
          getForceSpecParams<{ sinks?: ForceSink[] }>(
            state.forceSpecs,
            "gravitySinks",
          )?.sinks ?? [];
        const positionKey = [...semanticSinks, ...gravitySinks]
          .map(
            (s) =>
              `${s.id}:${s.position?.x ?? 0},${s.position?.y ?? 0},${s.position?.z ?? 0}`,
          )
          .join("|");

        if (positionKey !== lastHandledPositionKey) {
          lastHandledPositionKey = positionKey;
          applyForces();
        }
      }
    });
  }, [applyForces]);
};
