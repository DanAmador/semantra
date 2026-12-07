import { useEffect } from "react";

import type { SimulationForceRefs } from "@/features/scene/graph/simulation/hooks/useSimulationState";

export const useSimulationTopologyController = ({
  simulationTopologyVersion,
  updateSimulationVersion,
  simulationState,
}: {
  simulationTopologyVersion: number;
  updateSimulationVersion: () => void;
  simulationState: SimulationForceRefs;
}) => {
  useEffect(() => {
    if (
      simulationState.lastHandledTopologyVersionRef.current ===
      simulationTopologyVersion
    ) {
      return;
    }

    simulationState.lastHandledTopologyVersionRef.current =
      simulationTopologyVersion;
    simulationState.structureChangedRef.current = true;
    updateSimulationVersion();
    simulationState.latestApplyForcesRef.current();
  }, [
    simulationTopologyVersion,
    updateSimulationVersion,
    simulationState.lastHandledTopologyVersionRef,
    simulationState.latestApplyForcesRef,
    simulationState.structureChangedRef,
  ]);
};
