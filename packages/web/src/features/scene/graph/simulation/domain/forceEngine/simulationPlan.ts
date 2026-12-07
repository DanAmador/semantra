import type { SemanticShellFieldParams } from "./forceParams";
import { FORCE_TYPES } from "./forceTypes";
import {
  getForceExecutionTarget,
  type ForceExecutionTarget,
} from "./partitionForcePlan";
import type { ForceSpec } from "./types";

import type { WorkerForceLayerSpec } from "@/features/scene/graph/simulation/worker/workerMessages";

export type SimulationLayerTarget =
  | "workerD3Adapter"
  | "workerBufferKernel"
  | "metadata"
  | "unsupported";

export interface SimulationPlanLayer {
  spec: ForceSpec;
  target: SimulationLayerTarget;
}

export interface SimulationRuntimeRequirements {
  nodeScales: boolean;
  clusterTargets: boolean;
  semanticInfluences: readonly string[];
  constraintBuffer: boolean;
}

export interface SimulationPlanWarning {
  code: "unsupported-force";
  id: string;
  type: string;
  target: SimulationLayerTarget;
}

export interface SimulationPlan {
  generation: number;
  workerD3Adapter: SimulationPlanLayer[];
  workerBufferKernel: SimulationPlanLayer[];
  metadata: SimulationPlanLayer[];
  unsupported: SimulationPlanLayer[];
  runtimeRequirements: SimulationRuntimeRequirements;
  workerLayers: WorkerForceLayerSpec[];
  warnings: SimulationPlanWarning[];
}

const toLayerTarget = (
  target: ForceExecutionTarget | "unsupported",
): SimulationLayerTarget => {
  if (target === "worker-d3") return "workerD3Adapter";
  if (target === "worker-buffer") return "workerBufferKernel";
  if (target === "metadata") return "metadata";
  return "unsupported";
};

export const buildSimulationPlan = ({
  generation,
  specs,
}: {
  generation: number;
  specs: readonly ForceSpec[];
}): SimulationPlan => {
  const plan: SimulationPlan = {
    generation,
    workerD3Adapter: [],
    workerBufferKernel: [],
    metadata: [],
    unsupported: [],
    runtimeRequirements: {
      nodeScales: false,
      clusterTargets: false,
      semanticInfluences: [],
      constraintBuffer: true,
    },
    workerLayers: [],
    warnings: [],
  };
  const semanticInfluenceIds = new Set<string>();

  specs.forEach((spec) => {
    const target = toLayerTarget(getForceExecutionTarget(spec.type));
    const layer = { spec, target };
    plan[target].push(layer);
    if (target === "workerD3Adapter" || target === "workerBufferKernel") {
      plan.workerLayers.push({
        id: spec.id,
        type: spec.type,
        enabled: spec.enabled,
        priority: spec.priority,
        params: (spec.params ?? {}) as Record<string, unknown>,
        executionTarget: target,
      });
    }
    if (target === "unsupported") {
      plan.warnings.push({
        code: "unsupported-force",
        id: spec.id,
        type: spec.type,
        target,
      });
    }

    if (spec.type === FORCE_TYPES.COLLIDE) {
      plan.runtimeRequirements.nodeScales = true;
    }
    if (
      spec.type === FORCE_TYPES.X ||
      spec.type === FORCE_TYPES.Y ||
      spec.type === FORCE_TYPES.Z
    ) {
      plan.runtimeRequirements.clusterTargets = true;
    }
    if (spec.type === FORCE_TYPES.SEMANTIC_SHELL_FIELD) {
      const params = (spec.params ?? {}) as SemanticShellFieldParams;
      params.sinks?.forEach((sink) => semanticInfluenceIds.add(String(sink.id)));
    }
  });

  plan.runtimeRequirements.semanticInfluences = [...semanticInfluenceIds].sort();
  return plan;
};

export const getWorkerExecutableLayers = (
  plan: SimulationPlan,
): SimulationPlanLayer[] => [...plan.workerD3Adapter, ...plan.workerBufferKernel];
