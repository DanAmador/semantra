import {
  createSimulationBufferLayout,
  createZeroedPositionLayout,
  type PreviousKinematicsByNodeId,
  type SimulationBufferLayout,
  type TransferableSimulationLayout,
} from "./simulationBuffers";

import type { SimulationLink, SimulationNode } from "@/entities/brain/model/graphologyBrain.types";

const collectPreviousKinematics = (
  nodes: readonly SimulationNode[],
): PreviousKinematicsByNodeId => {
  const previous = new Map<string, {
    x?: number;
    y?: number;
    z?: number;
    vx?: number;
    vy?: number;
    vz?: number;
    fx?: number;
    fy?: number;
    fz?: number;
  }>();

  nodes.forEach((node) => {
    previous.set(String(node.id), {
      x: node.x,
      y: node.y,
      z: node.z,
      vx: node.vx,
      vy: node.vy,
      vz: node.vz,
      fx: node.fx,
      fy: node.fy,
      fz: node.fz,
    });
  });

  return previous;
};

export const buildProjectionSimulationLayout = ({
  nodes,
  links,
  generation,
  dimensionality,
  previousNodes = [],
}: {
  nodes: readonly SimulationNode[];
  links: readonly SimulationLink[];
  generation: number;
  dimensionality: 2 | 3;
  previousNodes?: readonly SimulationNode[];
}): SimulationBufferLayout =>
  createSimulationBufferLayout({
    nodes,
    links,
    generation,
    dimensionality,
    previousKinematicsByNodeId: collectPreviousKinematics(previousNodes),
  });

export const createOriginResetTransferLayout = (
  layout: SimulationBufferLayout,
): TransferableSimulationLayout => createZeroedPositionLayout(layout);
