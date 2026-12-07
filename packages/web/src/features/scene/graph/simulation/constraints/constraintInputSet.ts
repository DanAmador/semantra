import type { Vector3Like } from "three";

import type { SimulationConstraintContribution } from "@/features/scene/graph/simulation/state";

export type DragConstraintPositions = ReadonlyMap<string, Vector3Like>;

export interface ConstraintInputSet {
  draggedNodeIds: ReadonlySet<string>;
  dragPositions: DragConstraintPositions;
  collapsedNodeIds: ReadonlySet<string>;
  preserveFixedNodeIds: ReadonlySet<string>;
  pinToCurrentPositionNodeIds: ReadonlySet<string>;
  /** Nodes a drag let go of, held where they come to rest (#109). */
  heldNodeIds: ReadonlySet<string>;
}

export const createConstraintInputSet = ({
  draggedNodeIds,
  dragPositions,
  collapsedNodeIds,
  pinnedNodeIds,
  heldNodeIds = new Set(),
  constraintContributions,
}: {
  draggedNodeIds: ReadonlySet<string>;
  dragPositions: DragConstraintPositions;
  collapsedNodeIds: ReadonlySet<string>;
  pinnedNodeIds?: ReadonlySet<string>;
  heldNodeIds?: ReadonlySet<string>;
  constraintContributions: readonly SimulationConstraintContribution[];
}): ConstraintInputSet => {
  const preserveFixedNodeIds = new Set<string>();
  const pinToCurrentPositionNodeIds = new Set<string>();

  pinnedNodeIds?.forEach((id) => pinToCurrentPositionNodeIds.add(id));

  constraintContributions.forEach((contribution) => {
    contribution.preserveFixedNodeIds?.forEach((id) => preserveFixedNodeIds.add(id));
    contribution.pinToCurrentPositionNodeIds?.forEach((id) => pinToCurrentPositionNodeIds.add(id));
  });

  return {
    draggedNodeIds,
    dragPositions,
    collapsedNodeIds,
    preserveFixedNodeIds,
    pinToCurrentPositionNodeIds,
    heldNodeIds,
  };
};
