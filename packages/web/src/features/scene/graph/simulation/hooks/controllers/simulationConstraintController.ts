import type { BrainNodeAttributes, GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { SemanticInfluenceSource } from "@/features/scene/graph/simulation/buffers/simulationRuntimeBuffers";
import { buildConstraintBuffer } from "@/features/scene/graph/simulation/constraints/constraintBufferBuilder";
import { createConstraintInputSet } from "@/features/scene/graph/simulation/constraints/constraintInputSet";
import type { SimulationForceRefs } from "@/features/scene/graph/simulation/hooks/useSimulationState";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import {
  createSimulationRevisionVector,
  createSimulationUpdateEnvelope,
} from "@/features/scene/graph/simulation/worker/simulationUpdateEnvelope";
import { globalWorkerHandleRef } from "@/features/scene/graph/simulation/worker/workerHandle";
import { useSimulationConfigStore } from "@/shared/store";
import type { NodeObject } from "@/shared/types/graphData";

type BrainInstance = GraphologyBrain;

const collectCollapsedNodeIds = (): Set<string> => {
  return new Set<string>();
};

const collectPinnedNodeIds = ({
  brain,
  nodes,
}: {
  brain: BrainInstance;
  nodes: readonly NodeObject<BrainNodeAttributes>[];
}): Set<string> => {
  const pinnedNodeIds = new Set<string>();
  nodes.forEach((node) => {
    if (node.id == null) return;
    const nodeId = String(node.id);
    if (
      (brain.getNodeAttributes(nodeId) as { isPinned?: boolean } | undefined)
        ?.isPinned === true
    ) {
      pinnedNodeIds.add(nodeId);
    }
  });
  return pinnedNodeIds;
};

/**
 * Every node the brain has pinned: `isPinned`, which derivation paints from the Pin queries in one
 * bulk write per recompute (so a listener compares this set rather than reacting to every paint).
 */
export const pinnedNodeIdsIn = (brain: BrainInstance): Set<string> => {
  const pinnedNodeIds = new Set<string>();
  brain.graph.forEachNode((nodeId, attributes) => {
    if ((attributes as { isPinned?: boolean }).isPinned === true) pinnedNodeIds.add(String(nodeId));
  });
  return pinnedNodeIds;
};

export const postSimulationConstraints = ({
  brain,
  nodes,
  semanticInfluenceBySink,
  simulationState,
}: {
  brain: BrainInstance;
  nodes: readonly NodeObject<BrainNodeAttributes>[];
  semanticInfluenceBySink: SemanticInfluenceSource;
  simulationState: SimulationForceRefs;
}) => {
  const layout = useSimulationStore.getState().simulationLayout;
  if (!layout) return;
  const configSnapshot = useSimulationConfigStore.getState();
  const runtimeBuffers = simulationState.runtimeBuffersRef.current;
  runtimeBuffers.ensure(
    layout,
    Array.from(semanticInfluenceBySink.keys()),
  );
  const input = createConstraintInputSet({
    draggedNodeIds: configSnapshot.draggedNodeIds,
    dragPositions: configSnapshot.draggedNodePositions,
    collapsedNodeIds: collectCollapsedNodeIds(),
    pinnedNodeIds: collectPinnedNodeIds({
      brain,
      nodes,
    }),
    heldNodeIds: configSnapshot.heldNodeIds,
    constraintContributions: configSnapshot.getActiveConstraintContributions(),
  });
  const constraints = buildConstraintBuffer({
    layout,
    fixed: runtimeBuffers.fixed,
    input,
    dimensionality: configSnapshot.dimensionality,
  });
  layout.fixed.set(constraints.fixed);
  simulationState.constraintRevisionRef.current += 1;
  globalWorkerHandleRef.current?.post({
    type: "updateConstraints",
    envelope: createSimulationUpdateEnvelope({
      channel: "constraints",
      revisions: createSimulationRevisionVector({
        generation: layout.generation,
        topology: layout.generation,
        forcePlan: simulationState.forcePlanRevisionRef.current,
        runtime: simulationState.runtimeRevisionRef.current,
        constraints: simulationState.constraintRevisionRef.current,
      }),
      payload: { fixed: constraints.fixed },
    }),
  });
  return simulationState.constraintRevisionRef.current;
};
