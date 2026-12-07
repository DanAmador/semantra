import type { Vector3Like } from "three";

import {
  FIXED_FREE_VALUE,
  HELD_CONSTRAINT_FLAG,
  NODE_STRIDE,
} from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import type { SimulationBufferLayout } from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import type { ConstraintInputSet } from "@/features/scene/graph/simulation/constraints/constraintInputSet";

export interface ConstraintBufferBuildResult {
  fixed: Float32Array;
  collapsedNodeIds: Set<string>;
  validNodeIds: Set<string>;
}

export const buildConstraintBuffer = ({
  layout,
  fixed,
  input,
  dimensionality: _dimensionality,
}: {
  layout: SimulationBufferLayout;
  fixed: Float32Array;
  input: ConstraintInputSet;
  dimensionality: 2 | 3;
}): ConstraintBufferBuildResult => {
  fixed.fill(FIXED_FREE_VALUE);
  for (let i = 0; i < layout.nodeCount; i += 1) {
    fixed[i * NODE_STRIDE + 3] = 0;
  }
  const collapsedNodeIds = new Set<string>();
  const validNodeIds = new Set<string>();

  layout.nodeIds.forEach((nodeId, index) => {
    validNodeIds.add(nodeId);
    const offset = index * NODE_STRIDE;
    const writeFixed = (position: Vector3Like) => {
      fixed[offset] = Number(position.x ?? 0);
      fixed[offset + 1] = Number(position.y ?? 0);
      // Pin z at the node's actual position in every dimensionality; the plane
      // constraint skips pinned nodes, leaving them exactly where they're pinned.
      fixed[offset + 2] = Number(position.z ?? 0);
      fixed[offset + 3] = 1;
    };

    const dragPosition = input.draggedNodeIds.has(nodeId)
      ? input.dragPositions.get(nodeId)
      : undefined;
    if (dragPosition) {
      writeFixed(dragPosition);
      return;
    }

    if (input.collapsedNodeIds.has(nodeId)) {
      collapsedNodeIds.add(nodeId);
      const positionOffset = index * NODE_STRIDE;
      writeFixed({
        x: layout.positions[positionOffset] ?? 0,
        y: layout.positions[positionOffset + 1] ?? 0,
        z: layout.positions[positionOffset + 2] ?? 0,
      });
      return;
    }

    if (
      input.pinToCurrentPositionNodeIds.has(nodeId) ||
      input.preserveFixedNodeIds.has(nodeId)
    ) {
      const positionOffset = index * NODE_STRIDE;
      writeFixed({
        x: layout.positions[positionOffset] ?? 0,
        y: layout.positions[positionOffset + 1] ?? 0,
        z: layout.positions[positionOffset + 2] ?? 0,
      });
      return;
    }

    // A node a drag let go of: no pin, the worker keeps every force off it (#109).
    if (input.heldNodeIds.has(nodeId)) {
      fixed[offset + 3] = HELD_CONSTRAINT_FLAG;
    }
  });

  return { fixed, collapsedNodeIds, validNodeIds };
};
