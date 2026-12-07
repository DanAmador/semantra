import { MathUtils } from "three";

import type { D3Force } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import {
  criticalSpring,
  massFromEdgeCount,
} from "@/features/scene/graph/simulation/domain/springs";
import { toFiniteNumber } from "@/shared/lib/math";
import type { KinematicVector3Like } from "@/shared/lib/three";

export type LocalQueryTugDirection = "in" | "out";

export type LocalQueryTugDescriptor = Readonly<{
  id: string;
  targetNodeId: string;
  /** Virtual target used by local commands like selected-node reordering; when
   *  absent, the target node's live position is used. */
  targetPosition?: Readonly<{ x: number; y: number; z: number }>;
  nodeIds: readonly string[];
  direction: LocalQueryTugDirection;
  durationMs: number;
  startedAt: number;
  strength01: number;
  damping01: number;
  radius01: number;
  /** Optional directed target on the expansion ring. Omit for legacy radial tugs. */
  targetDirection?: Readonly<{ x: number; y: number; z: number }>;
}>;

export type LocalQueryTugsParams = Readonly<{
  tugs?: readonly LocalQueryTugDescriptor[];
  getNodeId?: (node: KinematicVector3Like & { id?: unknown }) => string;
  mapping?: Partial<{
    radiusMin: number;
    radiusMax: number;
    stiffnessMin: number;
    stiffnessMax: number;
    dampingMin: number;
    dampingMax: number;
    maxAccelMin: number;
    maxAccelMax: number;
  }>;
}>;

const DEFAULT_MAPPING = {
  radiusMin: 14,
  radiusMax: 420,
  stiffnessMin: 0.04,
  stiffnessMax: 0.9,
  dampingMin: 0.05,
  dampingMax: 1.5,
  maxAccelMin: 0.15,
  maxAccelMax: 14,
} as const;

// Inward "snap" is a kp-only boost, kd auto-tracks it via criticalSpring, so a
// strong inward pull is still critically damped (no overshoot), unlike the old
// blanket 10x on both stiffness and maxAccel.
const INWARD_KP_GAIN = 10;

const resolveRange = (
  mapping: LocalQueryTugsParams["mapping"],
  keyMin: keyof typeof DEFAULT_MAPPING,
  keyMax: keyof typeof DEFAULT_MAPPING,
) => {
  const min = Math.max(0, toFiniteNumber(mapping?.[keyMin], DEFAULT_MAPPING[keyMin]));
  const max = Math.max(min, toFiniteNumber(mapping?.[keyMax], DEFAULT_MAPPING[keyMax]));
  return [min, max] as const;
};

const smoothFadeOut = (t01: number) => {
  const t = MathUtils.clamp(t01, 0, 1);
  return 1 - t * t * (3 - 2 * t);
};

export const createLocalQueryTugForce = <
  Node extends KinematicVector3Like & { id?: unknown },
>(
  params: LocalQueryTugsParams,
): D3Force<Node> => {
  let nodes: Node[] = [];
  let nodeById = new Map<string, Node>();

  const getNodeId = params.getNodeId ?? ((node: Node) => String(node.id ?? ""));

  const force: D3Force<Node> = (alpha: number) => {
    const tugs = params.tugs ?? [];
    if (!nodes.length || tugs.length === 0) return;

    const now = Date.now();
    const [radiusMin, radiusMax] = resolveRange(
      params.mapping,
      "radiusMin",
      "radiusMax",
    );
    const [stiffnessMin, stiffnessMax] = resolveRange(
      params.mapping,
      "stiffnessMin",
      "stiffnessMax",
    );
    const [maxAccelMin, maxAccelMax] = resolveRange(
      params.mapping,
      "maxAccelMin",
      "maxAccelMax",
    );
    const alphaScale = Math.max(0.08, alpha);

    for (const tug of tugs) {
      const durationMs = Math.max(1, toFiniteNumber(tug.durationMs, 1));
      const elapsed = now - toFiniteNumber(tug.startedAt, now);
      if (elapsed < 0 || elapsed > durationMs) continue;

      const target = nodeById.get(tug.targetNodeId);
      if (!target && !tug.targetPosition) continue;

      const progress01 = MathUtils.clamp(elapsed / durationMs, 0, 1);
      const envelope = smoothFadeOut(progress01);
      const strength01 = MathUtils.clamp(tug.strength01, 0, 1);
      // tug.damping01 is intentionally no longer read here, critical damping
      // couples kd to kp (kd = 2*sqrt(kp*mass)), so damping is derived, not tuned.
      const radius01 = MathUtils.clamp(tug.radius01, 0, 1);
      const desiredRadius =
        tug.direction === "in"
          ? radiusMin
          : MathUtils.lerp(radiusMin, radiusMax, radius01);
      const baseKp = MathUtils.lerp(stiffnessMin, stiffnessMax, strength01);
      const kpForNode =
        tug.direction === "in" ? baseKp * INWARD_KP_GAIN : baseKp;
      const maxAccel = MathUtils.lerp(maxAccelMin, maxAccelMax, strength01);
      // The tug target is a node position, kept on the projection plane by the
      // always-last plane constraint, so pure 3D pull needs no z-zeroing.
      const targetX = tug.targetPosition?.x ?? target?.x ?? 0;
      const targetY = tug.targetPosition?.y ?? target?.y ?? 0;
      const targetZ = tug.targetPosition?.z ?? target?.z ?? 0;
      const directed = tug.targetDirection;
      const goalX = directed ? targetX + directed.x * desiredRadius : targetX;
      const goalY = directed ? targetY + directed.y * desiredRadius : targetY;
      const goalZ = directed ? targetZ + directed.z * desiredRadius : targetZ;

      for (const nodeId of tug.nodeIds) {
        if (nodeId === tug.targetNodeId && !tug.targetPosition) continue;
        const node = nodeById.get(nodeId);
        if (!node) continue;
        if (node.fx !== undefined || node.fy !== undefined || node.fz !== undefined) {
          continue;
        }

        const dx = goalX - (node.x ?? 0);
        const dy = goalY - (node.y ?? 0);
        const dz = goalZ - (node.z ?? 0);
        const distance = Math.max(1e-4, Math.sqrt(dx * dx + dy * dy + dz * dz));
        const ux = dx / distance;
        const uy = dy / distance;
        const uz = dz / distance;

        const vx = node.vx ?? 0;
        const vy = node.vy ?? 0;
        const vz = node.vz ?? 0;
        const velocityTowardTarget = vx * ux + vy * uy + vz * uz;
        const distanceError = distance - (directed ? 0 : desiredRadius);

        const mass = massFromEdgeCount(
          (node as { edgeCount?: number }).edgeCount ?? 0,
        );
        const { kp, kd } = criticalSpring(kpForNode, mass);
        let accelerationTowardTarget =
          ((kp * distanceError - kd * velocityTowardTarget) / mass) *
          strength01 *
          envelope *
          alphaScale;
        // Mass-scale the saturation ceiling: a fixed maxAccel would make heavy hubs
        // and light leaves saturate identically, erasing mass. Dividing by mass
        // keeps heavy nodes clamped lower.
        const massClamp = maxAccel / mass;
        accelerationTowardTarget = MathUtils.clamp(
          accelerationTowardTarget,
          -massClamp,
          massClamp,
        );
        // Discrete overshoot guard: cap the corrective accel so the node can't
        // cross the target ring in one tick, without lowering kp (settle time preserved).
        if (distanceError > 0) {
          const maxTowardAccel = distanceError - velocityTowardTarget;
          if (accelerationTowardTarget > maxTowardAccel) {
            accelerationTowardTarget = maxTowardAccel;
          }
        }

        node.vx = vx + ux * accelerationTowardTarget;
        node.vy = vy + uy * accelerationTowardTarget;
        node.vz = vz + uz * accelerationTowardTarget;
      }
    }
  };

  force.initialize = (nextNodes: Node[]) => {
    nodes = nextNodes;
    nodeById = new Map(nodes.map((node) => [getNodeId(node), node]));
  };

  return force;
};
