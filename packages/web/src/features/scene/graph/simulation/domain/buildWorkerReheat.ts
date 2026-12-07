/** Assembles the `WorkerReheat` message from a force frame plan and the node
 *  active-state change flag. */
import type { ForceFramePlan } from "@/features/scene/graph/simulation/domain/pipelineUtils";
import type { WorkerReheat } from "@/features/scene/graph/simulation/worker/workerMessages";

export const buildWorkerReheat = (
  plan: ForceFramePlan,
  nodeActiveSigChanged: boolean,
  structureDelta?: { added: number; removed: number; total: number },
): WorkerReheat => ({
  currentMode: plan.currentMode,
  pipelineChanged: plan.pipelineDiff.pipelineChanged || nodeActiveSigChanged,
  pipelineShapeUnchanged:
    plan.pipelineDiff.pipelineShapeUnchanged && !nodeActiveSigChanged,
  structureChanged: plan.pipelineDiff.structureChanged,
  interactionActive: plan.interactionActive,
  simulationWarmRequestCount: plan.simulationWarmRequestCount,
  structureDelta,
});
