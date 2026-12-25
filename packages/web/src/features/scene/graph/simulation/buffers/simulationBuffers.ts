import { resolveEndpointId } from "@/entities/brain/lib/forceGraph";
import type { SimulationLink, SimulationNode } from "@/entities/brain/model/graphologyBrain.types";
import { hash01 } from "@/features/scene/graph/simulation/lib/deterministicSeed";
import { countScale } from "@/features/scene/graph/view/Graph/Nodes/runtime/computeDegreeScale";

export const NODE_STRIDE = 4;
const LINK_STRIDE = 2;
export const FIXED_FREE_VALUE = Number.NaN;
/**
 * The fourth slot of a node's `fixed` entry says what its constraint is: 0 free, 1 pinned at the
 * first three slots, or this: held (#109). A held node has no pin; no force moves it, and it keeps
 * only the momentum it already has, so a node a drag let go of rests where it was put.
 */
export const HELD_CONSTRAINT_FLAG = 2;

export interface SimulationBufferLayout {
  nodeCount: number;
  linkCount: number;
  generation: number;
  nodeIds: string[];
  nodeIndexById: Map<string, number>;
  positions: Float32Array;
  velocities: Float32Array;
  fixed: Float32Array;
  nodeMeta: Float32Array;
  links: Uint32Array;
  /**
   * Each link's relation (its `type`, null for none), parallel to `links`: what the per-link
   * strengths read (#116). Main-thread only; the worker never needs it.
   */
  linkRelations?: (string | null)[];
}

export interface TransferableSimulationLayout {
  nodeCount: number;
  linkCount: number;
  generation: number;
  nodeIds: string[];
  positions: Float32Array;
  velocities: Float32Array;
  fixed: Float32Array;
  nodeMeta: Float32Array;
  links: Uint32Array;
}

export type PreviousKinematicsByNodeId = ReadonlyMap<
  string,
  {
    x?: number;
    y?: number;
    z?: number;
    vx?: number;
    vy?: number;
    vz?: number;
    fx?: number;
    fy?: number;
    fz?: number;
  }
>;

const hashStringToUnit = (value: string | null | undefined): number => {
  if (!value) return 0;
  return hash01(value);
};

const createNodeIndex = (nodes: readonly SimulationNode[]) => {
  const nodeIds: string[] = [];
  const nodeIndexById = new Map<string, number>();

  nodes.forEach((node) => {
    const nodeId = String(node.id ?? "");
    if (!nodeId || nodeIndexById.has(nodeId)) return;
    nodeIndexById.set(nodeId, nodeIds.length);
    nodeIds.push(nodeId);
  });

  return { nodeIds, nodeIndexById };
};

export const createSimulationBufferLayout = ({
  nodes,
  links,
  generation,
  dimensionality: _dimensionality,
  previousKinematicsByNodeId = new Map(),
}: {
  nodes: readonly SimulationNode[];
  links: readonly SimulationLink[];
  generation: number;
  dimensionality: 2 | 3;
  previousKinematicsByNodeId?: PreviousKinematicsByNodeId;
}): SimulationBufferLayout => {
  const { nodeIds, nodeIndexById } = createNodeIndex(nodes);
  const nodeCount = nodeIds.length;
  const positions = new Float32Array(nodeCount * NODE_STRIDE);
  const velocities = new Float32Array(nodeCount * NODE_STRIDE);
  const fixed = new Float32Array(nodeCount * NODE_STRIDE);
  const nodeMeta = new Float32Array(nodeCount * NODE_STRIDE);
  fixed.fill(FIXED_FREE_VALUE);

  nodes.forEach((node) => {
    const nodeId = String(node.id ?? "");
    const index = nodeIndexById.get(nodeId);
    if (index === undefined) return;

    const previous = previousKinematicsByNodeId.get(nodeId);
    const offset = index * NODE_STRIDE;
    // z/vz/fz are seeded as-is regardless of dimensionality; the plane-projection
    // constraint is the sole flattener, gliding z toward the frame.
    const x = node.x ?? previous?.x ?? 0;
    const y = node.y ?? previous?.y ?? 0;
    const z = node.z ?? previous?.z ?? 0;
    const vx = node.vx ?? previous?.vx ?? 0;
    const vy = node.vy ?? previous?.vy ?? 0;
    const vz = node.vz ?? previous?.vz ?? 0;
    const fx = node.fx ?? previous?.fx;
    const fy = node.fy ?? previous?.fy;
    const fz = node.fz ?? previous?.fz;

    positions[offset] = x;
    positions[offset + 1] = y;
    positions[offset + 2] = z;
    positions[offset + 3] = 1;
    velocities[offset] = vx;
    velocities[offset + 1] = vy;
    velocities[offset + 2] = vz;
    velocities[offset + 3] = 0;
    fixed[offset] = fx ?? FIXED_FREE_VALUE;
    fixed[offset + 1] = fy ?? FIXED_FREE_VALUE;
    fixed[offset + 2] = fz ?? FIXED_FREE_VALUE;
    fixed[offset + 3] =
      fx !== undefined || fy !== undefined || fz !== undefined ? 1 : 0;
    nodeMeta[offset] = (node as { scale?: number }).scale ?? 1;
    nodeMeta[offset + 1] = (node as { edgeCount?: number }).edgeCount ?? 0;
    nodeMeta[offset + 2] = hashStringToUnit(
      (node as { type?: string | null; kind?: string | null }).type ??
        (node as { kind?: string | null }).kind ??
        null,
    );
    // The size of a node drawn by a count (#276), else 0: collide keeps that dot clear.
    nodeMeta[offset + 3] = countScale(node as Parameters<typeof countScale>[0]) ?? 0;
  });

  const linkPairs: number[] = [];
  const linkRelations: (string | null)[] = [];
  links.forEach((link) => {
    const sourceId = resolveEndpointId(link.source);
    const targetId = resolveEndpointId(link.target);
    const sourceIndex = sourceId ? nodeIndexById.get(sourceId) : undefined;
    const targetIndex = targetId ? nodeIndexById.get(targetId) : undefined;
    if (sourceIndex === undefined || targetIndex === undefined) return;
    linkPairs.push(sourceIndex, targetIndex);
    const relation = (link as { type?: unknown }).type;
    linkRelations.push(typeof relation === "string" && relation.length > 0 ? relation : null);
  });

  return {
    nodeCount,
    linkCount: linkPairs.length / LINK_STRIDE,
    generation,
    nodeIds,
    nodeIndexById,
    positions,
    velocities,
    fixed,
    nodeMeta,
    links: Uint32Array.from(linkPairs),
    linkRelations,
  };
};

export const toTransferableSimulationLayout = (
  layout: SimulationBufferLayout,
): TransferableSimulationLayout => ({
  nodeCount: layout.nodeCount,
  linkCount: layout.linkCount,
  generation: layout.generation,
  nodeIds: [...layout.nodeIds],
  positions: new Float32Array(layout.positions),
  velocities: new Float32Array(layout.velocities),
  fixed: new Float32Array(layout.fixed),
  nodeMeta: new Float32Array(layout.nodeMeta),
  links: new Uint32Array(layout.links),
});

export const getSimulationLayoutTransferables = (
  layout: TransferableSimulationLayout,
): Transferable[] => [
  layout.positions.buffer,
  layout.velocities.buffer,
  layout.fixed.buffer,
  layout.nodeMeta.buffer,
  layout.links.buffer,
];

export const createZeroedPositionLayout = (
  layout: SimulationBufferLayout,
): TransferableSimulationLayout => {
  const next = toTransferableSimulationLayout(layout);
  next.positions.fill(0);
  next.velocities.fill(0);
  for (let i = 0; i < next.nodeCount; i += 1) {
    next.positions[i * NODE_STRIDE + 3] = 1;
  }
  return next;
};
