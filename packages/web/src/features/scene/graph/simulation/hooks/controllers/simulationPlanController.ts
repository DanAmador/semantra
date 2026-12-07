import {
  buildSimulationPlan,
  type SimulationPlan,
} from "@/features/scene/graph/simulation/domain/forceEngine/simulationPlan";
import type { ForceSpec } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import type { SimulationForceRefs } from "@/features/scene/graph/simulation/hooks/useSimulationState";
import {
  createSimulationRevisionVector,
  createSimulationUpdateEnvelope,
} from "@/features/scene/graph/simulation/worker/simulationUpdateEnvelope";
import { globalWorkerHandleRef } from "@/features/scene/graph/simulation/worker/workerHandle";
import type { WorkerReheat } from "@/features/scene/graph/simulation/worker/workerMessages";

const warnSimulationPlanIssues = (simulationPlan: SimulationPlan) => {
  if (!import.meta.env.DEV || simulationPlan.warnings.length === 0) return;
  const unsupported = simulationPlan.warnings.filter(
    (warning) => warning.code === "unsupported-force",
  );
  if (unsupported.length > 0) {
    console.warn("[Simulation] Unsupported force specs skipped by worker", {
      specs: unsupported.map(({ id, type, target }) => ({ id, type, target })),
    });
  }
};

export const buildSimulationPlanPayload = (generation: number, specs: readonly ForceSpec[]) => {
  const simulationPlan = buildSimulationPlan({ generation, specs });
  warnSimulationPlanIssues(simulationPlan);
  return simulationPlan;
};

export const postSimulationForcePlan = ({
  simulationPlan,
  reheat,
  runtimeSignature,
  runtimeRevision,
  simulationState,
}: {
  simulationPlan: SimulationPlan;
  reheat: WorkerReheat;
  runtimeSignature: string;
  runtimeRevision: number;
  simulationState: SimulationForceRefs;
}) => {
  simulationState.forcePlanRevisionRef.current += 1;
  globalWorkerHandleRef.current?.post({
    type: "updateForcePlan",
    envelope: createSimulationUpdateEnvelope({
      channel: "forcePlan",
      revisions: createSimulationRevisionVector({
        generation: simulationPlan.generation,
        topology: simulationPlan.generation,
        forcePlan: simulationState.forcePlanRevisionRef.current,
        runtime: runtimeRevision,
        constraints: simulationState.constraintRevisionRef.current,
      }),
      payload: {
        layers: simulationPlan.workerLayers,
        reheat,
        runtimeSignature,
        topologyGeneration: simulationPlan.generation,
      },
    }),
  });
};
