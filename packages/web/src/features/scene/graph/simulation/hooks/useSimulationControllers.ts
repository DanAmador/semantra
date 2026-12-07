import { useCallback } from "react";
import type { Vector3Like } from "three";
import { useShallow } from "zustand/react/shallow";

import { useGraphStore } from "@/entities/brain/store";
import { useGraphProjectionRuntime } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { useGraphVisualRuntime } from "@/features/scene/graph/runtime/GraphVisualRuntime";
import type { SimulationBufferLayout } from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import type { SimulationPlan } from "@/features/scene/graph/simulation/domain/forceEngine/simulationPlan";
import type { ForceSpec } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import { postSimulationConstraints } from "@/features/scene/graph/simulation/hooks/controllers/simulationConstraintController";
import { buildSimulationPlanPayload, postSimulationForcePlan } from "@/features/scene/graph/simulation/hooks/controllers/simulationPlanController";
import { postSimulationRuntime } from "@/features/scene/graph/simulation/hooks/controllers/simulationRuntimeController";
import { useSimulationSemanticRuntime } from "@/features/scene/graph/simulation/hooks/controllers/useSimulationSemanticRuntime";
import type { SimulationForceRefs } from "@/features/scene/graph/simulation/hooks/useSimulationState";
import type { LinkWeights } from "@/features/scene/graph/simulation/lib/linkWeights";
import type { WorkerReheat } from "@/features/scene/graph/simulation/worker/workerMessages";
import type { ProjectionFrame } from "@/shared/types/simulation";

export const useSimulationControllers = (simulationState: SimulationForceRefs) => {
  const { nodeScalesRef } = useGraphVisualRuntime();
  const { projectionRef } = useGraphProjectionRuntime();
  const { brain } = useGraphStore(
    useShallow((state) => ({
      brain: state.brain,
    })),
  );

  const { semanticEnabled, semanticInfluenceBySink } =
    useSimulationSemanticRuntime({ brain });

  const buildPlan = useCallback(({
    generation,
    specs,
  }: {
    generation: number;
    specs: readonly ForceSpec[];
  }) => {
    return buildSimulationPlanPayload(generation, specs);
  }, []);

  const postForcePlan = useCallback(({
    simulationPlan,
    reheat,
    runtimeSignature,
    runtimeRevision,
  }: {
    simulationPlan: SimulationPlan;
    reheat: WorkerReheat;
    runtimeSignature: string;
    runtimeRevision: number;
  }) => {
    postSimulationForcePlan({
      simulationPlan,
      reheat,
      runtimeSignature,
      runtimeRevision,
      simulationState,
    });
  }, [simulationState]);

  const postRuntime = useCallback(({
    layout,
    dimensionality,
    projectionFrame,
    projectionFrameEpoch,
    clusterTargetById,
    semanticSinkIds,
    runtimeSignature,
    edgeActiveStates,
    nodeActiveStates,
    linkWeights,
  }: {
    layout: SimulationBufferLayout;
    dimensionality: 2 | 3;
    projectionFrame: ProjectionFrame | null;
    projectionFrameEpoch: number;
    clusterTargetById: ReadonlyMap<string, Vector3Like>;
    semanticSinkIds: readonly string[];
    runtimeSignature: string;
    edgeActiveStates?: Uint8Array;
    nodeActiveStates?: Uint8Array;
    linkWeights?: LinkWeights | null;
  }) => {
    return postSimulationRuntime({
      layout,
      dimensionality,
      projectionFrame,
      projectionFrameEpoch,
      clusterTargetById,
      semanticSinkIds,
      runtimeSignature,
      edgeActiveStates,
      nodeActiveStates,
      linkWeights,
      nodeScalesRef,
      semanticInfluenceBySink,
      simulationState,
    });
  }, [nodeScalesRef, semanticInfluenceBySink, simulationState]);

  const postConstraints = useCallback(() => {
    return postSimulationConstraints({
      brain,
      nodes: projectionRef.current.nodes,
      semanticInfluenceBySink,
      simulationState,
    });
  }, [brain, projectionRef, semanticInfluenceBySink, simulationState]);

  return {
    semanticEnabled,
    semanticInfluenceBySink,
    postRuntime,
    postConstraints,
    buildPlan,
    postForcePlan,
  };
};
