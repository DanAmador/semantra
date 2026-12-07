import type { NodeGpuPool } from "../NodeGpuPool";

export interface ReconcileResult {
  poolChanged: boolean;
  nextGeneration: number | null;
}

export function reconcileNodeSlots(
  pool: NodeGpuPool,
  nodeIds: string[],
  simulationLayout: {
    generation: number;
    nodeIds: string[];
    nodeIndexById: Map<string, number>;
  } | null,
  lastGeneration: number | null,
  /** Nodes that left but fade as ghosts for now (#75, `removalFades.ts`): their slots stay drawn. */
  isFading?: (nodeId: string) => boolean
): ReconcileResult {
  const poolChanged = pool.reconcile(nodeIds, isFading);

  if (simulationLayout) {
    const nodeIndexById = simulationLayout.nodeIndexById;
    if (
      poolChanged ||
      lastGeneration !== simulationLayout.generation
    ) {
      pool.rebuildSimulationSlotMapping(
        simulationLayout.nodeIds,
        nodeIndexById
      );
    }
    return {
      poolChanged,
      nextGeneration: simulationLayout.generation,
    };
  } else {
    if (lastGeneration !== null) {
      pool.rebuildSimulationSlotMapping([], new Map());
    }
    return {
      poolChanged,
      nextGeneration: null,
    };
  }
}
