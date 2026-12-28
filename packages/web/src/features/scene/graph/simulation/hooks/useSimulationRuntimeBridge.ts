import { useShallow } from "zustand/react/shallow";

import { useGraphProjectionRuntime } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { useSimulationEffects } from "@/features/scene/graph/simulation/hooks/useSimulationEffects";
import { useSimulationForceApplication } from "@/features/scene/graph/simulation/hooks/useSimulationForceApplication";
import { useSimulationState } from "@/features/scene/graph/simulation/hooks/useSimulationState";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";

/** Orchestrates simulation buffers, plan builders, and constraint posts to the worker. */
export const useSimulationRuntimeBridge = () => {
  const { simulationTopologyVersionRef } = useGraphProjectionRuntime();
  const { simulationLayout } = useSimulationStore(
    useShallow((state) => ({
      simulationLayout: state.simulationLayout,
    })),
  );

  const simulationState = useSimulationState({
    simulationLayout,
    simulationTopologyVersion: simulationTopologyVersionRef.current,
  });

  useSimulationForceApplication({ simulationState });
  useSimulationEffects({ simulationState });
};
