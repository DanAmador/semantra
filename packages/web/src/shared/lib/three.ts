import type { Vector3Like } from "three";

export type KinematicVector3Like = Partial<Vector3Like> & {
  vx?: number;
  vy?: number;
  vz?: number;
  fx?: number;
  fy?: number;
  fz?: number;
};

/**
 * A d3-force node is "pinned" when any fixed coordinate is set: such nodes are held in place and
 * skipped by constraint/attraction forces. Canonical predicate for cold paths; 60Hz worker loops
 * keep it inlined instead to avoid call overhead.
 */
export const isPinned = (node: KinematicVector3Like): boolean =>
  node.fx !== undefined || node.fy !== undefined || node.fz !== undefined;
