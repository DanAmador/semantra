import type { Vector3Like } from "three";

import { signedPlaneDistance } from "@/features/scene/graph/simulation/forces/planeConstraintForce";

/** The plane constraint drives every node's normal offset toward 0, flattening the
 *  graph; these helpers remember each node's offset at flatten time and restore it
 *  on 3D re-entry so depth survives the round trip. */

/** Minimal positional shape shared by capture and restore (a SimulationNode). */
export interface DepthMemoryNode {
  id: string | number;
  x?: number;
  y?: number;
  z?: number;
}

/** Snapshot each node's signed normal offset, keyed by id. Call at frame activation, before the constraint flattens. */
export const captureDepthOffsets = (
  nodes: readonly DepthMemoryNode[],
  normal: Vector3Like,
  origin: Vector3Like,
): Map<string, number> => {
  const offsets = new Map<string, number>();
  for (const node of nodes) {
    if (!node) continue;
    offsets.set(
      String(node.id),
      signedPlaneDistance(node.x ?? 0, node.y ?? 0, node.z ?? 0, normal, origin),
    );
  }
  return offsets;
};

/** Restores each node's position to its stored normal offset, moving only along the
 *  normal. Nodes without a stored offset are left untouched and re-inflate from 0. */
export const applyDepthOffsets = (
  nodes: readonly DepthMemoryNode[],
  offsets: ReadonlyMap<string, number>,
  normal: Vector3Like,
  origin: Vector3Like,
): void => {
  for (const node of nodes) {
    if (!node) continue;
    const stored = offsets.get(String(node.id));
    if (stored === undefined) continue;
    const px = node.x ?? 0;
    const py = node.y ?? 0;
    const pz = node.z ?? 0;
    const delta = stored - signedPlaneDistance(px, py, pz, normal, origin);
    // Vector3Like's x/y/z are readonly in three's typings; write through a mutable view.
    const mutable = node as { x?: number; y?: number; z?: number };
    mutable.x = px + delta * normal.x;
    mutable.y = py + delta * normal.y;
    mutable.z = pz + delta * normal.z;
  }
};
