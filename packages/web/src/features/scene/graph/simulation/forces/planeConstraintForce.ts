import { Quaternion, Vector3 } from "three";
import type { Vector3Like } from "three";

import type { D3Force } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import { isPinned, type KinematicVector3Like } from "@/shared/lib/three";

/** Projects nodes onto an arbitrary plane (normal = world +Z rotated by the frame
 *  quaternion) instead of hard-zeroing z: d = n·(p-o), p <- p - d*n*decay, v <- v -
 *  (n·v)*n. decay=1 snaps; decay<1 softly glides in after a frame change. */

/** Half-life of the soft flatten glide under a warm (~60fps) sim. */
export const PLANE_CONSTRAINT_HALF_LIFE_MS = 800;

/** Per-tick decay so the normal distance halves every HALF_LIFE_MS at ~60fps: (1−decay)^(60·halfLifeSec) = 0.5. */
export const PLANE_CONSTRAINT_SOFT_DECAY =
  1 - Math.pow(0.5, 1000 / (60 * PLANE_CONSTRAINT_HALF_LIFE_MS));

/** Time after a frame change to snap to decay=1; ~5 half-lives leaves residual <4%, imperceptible. */
export const PLANE_CONSTRAINT_SETTLE_MS = PLANE_CONSTRAINT_HALF_LIFE_MS * 5;

/** Soft decay inside the transition window, hard (1) once settled; shared by the d3 force and worker post-pass so both ramp identically. */
export const resolvePlaneConstraintDecay = (elapsedMs: number): number =>
  elapsedMs >= PLANE_CONSTRAINT_SETTLE_MS ? 1 : PLANE_CONSTRAINT_SOFT_DECAY;

/** Plane normal: world +Z rotated by `quaternion`, normalized. Derive once per frame change, never per node per tick. */
export const planeNormalFromQuaternion = (
  quaternion: readonly [number, number, number, number],
): Vector3Like => {
  const n = new Vector3(0, 0, 1).applyQuaternion(
    new Quaternion(quaternion[0], quaternion[1], quaternion[2], quaternion[3]),
  );
  n.normalize();
  return { x: n.x, y: n.y, z: n.z };
};

/** Signed normal distance d = n·(p−o); a plain number so it can run in the per-node/per-tick worker hot loop without allocating. */
export const signedPlaneDistance = (
  px: number,
  py: number,
  pz: number,
  normal: Vector3Like,
  origin: Vector3Like,
): number =>
  normal.x * (px - origin.x) +
  normal.y * (py - origin.y) +
  normal.z * (pz - origin.z);

/** Projects a bare point onto the plane, returning a fresh point (never mutates the
 *  input); fine to allocate since this runs per runtime update, not per tick. */
export const projectPointOntoPlane = (
  point: Vector3Like,
  normal: Vector3Like,
  origin: Vector3Like,
  decay = 1,
): { x: number; y: number; z: number } => {
  const px = point.x ?? 0;
  const py = point.y ?? 0;
  const pz = point.z ?? 0;
  const pull = signedPlaneDistance(px, py, pz, normal, origin) * decay;
  return {
    x: px - pull * normal.x,
    y: py - pull * normal.y,
    z: pz - pull * normal.z,
  };
};

/** Projects a node's position/velocity onto the plane in place; runs in the worker's
 *  per-tick post-pass so it must allocate nothing. `decay` scales only the positional
 *  pull, normal velocity is always removed. */
export const projectNodeOntoPlane = (
  node: KinematicVector3Like,
  normal: Vector3Like,
  origin: Vector3Like,
  decay: number,
): void => {
  // Vector3Like's x/y/z are readonly in three's typings; write through a mutable view.
  const mutable = node as {
    x?: number;
    y?: number;
    z?: number;
    vx?: number;
    vy?: number;
    vz?: number;
  };
  const px = node.x ?? 0;
  const py = node.y ?? 0;
  const pz = node.z ?? 0;
  const pull = signedPlaneDistance(px, py, pz, normal, origin) * decay;
  mutable.x = px - pull * normal.x;
  mutable.y = py - pull * normal.y;
  mutable.z = pz - pull * normal.z;

  const vx = node.vx ?? 0;
  const vy = node.vy ?? 0;
  const vz = node.vz ?? 0;
  const vn = normal.x * vx + normal.y * vy + normal.z * vz;
  mutable.vx = vx - vn * normal.x;
  mutable.vy = vy - vn * normal.y;
  mutable.vz = vz - vn * normal.z;
};

/** Serializable params on the `planeConstraint` force spec; `epoch` changes on every frame change so a param diff recreates the force and resets its soft-glide timer. */
export interface PlaneConstraintForceSpecParams {
  quaternion: [number, number, number, number];
  origin: Vector3Like;
  epoch: number;
}

export interface PlaneConstraintForceOptions {
  /** Unit plane normal (see `planeNormalFromQuaternion`), derived once upstream. */
  normal: Vector3Like;
  /** A point on the plane. */
  origin: Vector3Like;
  /** Injectable clock (defaults to `performance.now`) for deterministic tests. */
  now?: () => number;
}

/** d3-force projection layer: work lives in `.constrain()` since projection is a
 *  post-integration constraint; a fresh instance per frame change resets the
 *  soft-glide timer. Production worker sim uses `projectNodeOntoPlane` directly. */
export const createPlaneConstraintForce = <Node extends KinematicVector3Like>(
  options: PlaneConstraintForceOptions,
): D3Force<Node> => {
  const now = options.now ?? (() => performance.now());
  const startedAt = now();
  let nodes: Node[] = [];

  const force: D3Force<Node> = () => {
    // No-op: projection is a post-integration constraint (see `.constrain`).
  };

  force.initialize = (nextNodes: Node[]) => {
    nodes = nextNodes;
  };

  force.constrain = () => {
    const decay = resolvePlaneConstraintDecay(now() - startedAt);
    for (const node of nodes) {
      if (!node || isPinned(node)) continue;
      projectNodeOntoPlane(node, options.normal, options.origin, decay);
    }
  };

  return force;
};
