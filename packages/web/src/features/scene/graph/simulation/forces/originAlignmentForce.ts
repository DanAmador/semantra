import type { D3Force } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import { MAX_ORIGIN_PULL } from "@/features/scene/graph/simulation/domain/springs";
import { toFiniteNumber } from "@/shared/lib/math";
import type { KinematicVector3Like } from "@/shared/lib/three";

export type OriginAlignmentForceParams = Readonly<{
  /** Pull strength toward world origin (0..1 typical). */
  strength?: number;
  /** Whether to skip nodes that currently have fixed positions (defaults to true). */
  respectFixed?: boolean;
}>;

type NodeLike = KinematicVector3Like;

export const createOriginAlignmentForce = <Node extends NodeLike>(
  params: OriginAlignmentForceParams
): D3Force<Node> & {
  strength?: (value?: number) => number | D3Force<Node>;
} => {
  let nodes: Node[] = [];

  let pullStrength = Math.max(0, toFiniteNumber(params.strength, 0.25));
  const respectFixed = params.respectFixed !== false;

  const force: D3Force<Node> & {
    strength?: (value?: number) => number | D3Force<Node>;
  } = (alpha: number) => {
    if (!nodes.length) return;

    const pull = Math.max(0, pullStrength);
    if (pull <= 0) return;

    let sumX = 0;
    let sumY = 0;
    let sumZ = 0;
    let count = 0;

    for (const node of nodes) {
      if (!node) continue;
      const pinned =
        respectFixed &&
        (node.fx !== undefined || node.fy !== undefined || node.fz !== undefined);
      if (pinned) continue;

      sumX += Number.isFinite(node.x) ? (node.x as number) : 0;
      sumY += Number.isFinite(node.y) ? (node.y as number) : 0;
      sumZ += Number.isFinite(node.z) ? (node.z as number) : 0;
      count++;
    }

    if (count === 0) return;

    const cx = sumX / count;
    const cy = sumY / count;
    const cz = sumZ / count;

    // Pure 3D pull toward the origin; the origin lies on the projection plane,
    // so any normal-direction component is cancelled by the always-last
    // plane-projection constraint, the sole flattener.
    const ax = -cx * pull * alpha;
    const ay = -cy * pull * alpha;
    const az = -cz * pull * alpha;

    const len = Math.sqrt(ax * ax + ay * ay + az * az);
    const scale = len > MAX_ORIGIN_PULL ? MAX_ORIGIN_PULL / len : 1.0;

    const fx = ax * scale;
    const fy = ay * scale;
    const fz = az * scale;

    for (const node of nodes) {
      if (!node) continue;
      const pinned =
        respectFixed &&
        (node.fx !== undefined || node.fy !== undefined || node.fz !== undefined);
      if (pinned) continue;

      node.vx = (node.vx ?? 0) + fx;
      node.vy = (node.vy ?? 0) + fy;
      node.vz = (node.vz ?? 0) + fz;
    }
  };

  force.initialize = (nextNodes: Node[]) => {
    nodes = nextNodes;
  };

  force.strength = (value?: number) => {
    if (value === undefined) {
      return pullStrength;
    }
    pullStrength = Math.max(0, Number(value));
    return force;
  };

  return force;
};
