import { MathUtils, Vector3 } from "three";
import type { Vector3Like } from "three";

import type { D3Force } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import {
  criticalSpring,
  massFromEdgeCount,
} from "@/features/scene/graph/simulation/domain/springs";
import { signedPlaneDistance } from "@/features/scene/graph/simulation/forces/planeConstraintForce";
import { toFiniteNumber } from "@/shared/lib/math";
import type { KinematicVector3Like } from "@/shared/lib/three";
import type { SemanticShellSinkDescriptor } from "@/shared/types/forces";

export type { SemanticShellSinkDescriptor } from "@/shared/types/forces";

// Fixed dynamics, deliberately not user-tunable: strength is the node's
// normalized similarity, these constants only shape the feel (arcade snap,
// slightly underdamped so travel is traceable).
const K_P = 1.6;
const A_MAX = 80;
const ALPHA_FLOOR = 0.3;
const CORE_EXCLUSION = 0.08;
const INNER_PADDING = 6;
const NODE_RADIUS_BASE = 12;
const PACKING_GAP = 3;
const CONSTRAINT_ITERATIONS = 4;
// Extrusion: a sink disc may not contain non-members. Gentler than capture
// (K_OUT < K_P) so a contested rim resolves toward whoever captured it;
// RIM_MARGIN is the park radius (fraction of R) for evicted nodes.
const K_OUT = 0.8;
const RIM_MARGIN = 1.1;

/** Plane a projection frame flattens onto; `null` means 3D, the force runs unprojected. */
export interface SemanticShellFrame {
  normal: Vector3Like;
  origin: Vector3Like;
}

interface SemanticShellFieldForceOptions<Node> {
  sinks: SemanticShellSinkDescriptor<Node>[];
  getNodeId: (node: Node) => string;
  /** Signed similarity in [-1, 1]: w > 0 captured, w < 0 scored-but-rejected, 0
   *  unscored. The rim is the threshold isoline: pull owns positives, extrusion
   *  owns negatives/zero. */
  getNodeInfluenceSigned?: (nodeId: string, sinkId: string) => number;
  getNodesInfluencedBySink?: (sinkId: string) => readonly string[] | undefined;
  /** Active projection frame; when set, shell centers and the degenerate-fallback axis
   *  are projected in-plane so they never fight the plane-projection constraint. */
  frame?: SemanticShellFrame | null;
  enabled?: boolean;
  /** normalized radius01 → world-units range. */
  mapping?: Partial<{ radiusMin: number; radiusMax: number }>;
}

export const DEFAULT_SEMANTIC_SHELL_FIELD_MAPPING = {
  radiusMin: 80,
  radiusMax: 2200,
} as const;

type ResolvedSemanticShellRadiusMapping = Readonly<{
  radiusMin: number;
  radiusMax: number;
}>;

export const resolveSemanticShellRadiusMapping = (
  mapping: SemanticShellFieldForceOptions<never>["mapping"] | undefined
): ResolvedSemanticShellRadiusMapping => {
  const m = mapping ?? {};
  const radiusMin = Math.max(
    0,
    toFiniteNumber(m.radiusMin, DEFAULT_SEMANTIC_SHELL_FIELD_MAPPING.radiusMin)
  );
  const radiusMax = Math.max(
    radiusMin,
    toFiniteNumber(m.radiusMax, DEFAULT_SEMANTIC_SHELL_FIELD_MAPPING.radiusMax)
  );
  return { radiusMin, radiusMax };
};

export const resolveSemanticShellSinkRadius = (
  sink: Pick<SemanticShellSinkDescriptor<never>, "shell">,
  mapping: ResolvedSemanticShellRadiusMapping
) => {
  const radius01 = MathUtils.clamp(sink.shell?.radius01 ?? 0.08, 0, 1);
  const radius = MathUtils.lerp(mapping.radiusMin, mapping.radiusMax, radius01);
  return { radius: Math.max(1e-3, radius), radius01 } as const;
};

export const createSemanticShellFieldForce = <
  Node extends KinematicVector3Like,
>(
  options: SemanticShellFieldForceOptions<Node>
): D3Force<Node> => {
  let nodeById = new Map<string, Node>();
  const getNodeInfluenceSigned = options.getNodeInfluenceSigned ?? (() => 0);

  // Frame projection precompute: derived once per force instance (recreated on
  // frame change), never per node per tick.
  const frame = options.frame ?? null;
  const planeNormal = frame?.normal ?? null;
  const planeOrigin = frame?.origin ?? { x: 0, y: 0, z: 0 };

  // In-plane orthonormal basis (e1, e2). The hash axis is generated directly in
  // this basis (cos·e1 + sin·e2) rather than projected after the fact, so it's
  // always a unit vector in the plane and can never end up parallel to the normal.
  let basisE1: Vector3Like | null = null;
  let basisE2: Vector3Like | null = null;
  if (planeNormal) {
    const n = new Vector3(planeNormal.x, planeNormal.y, planeNormal.z).normalize();
    const ref = Math.abs(n.z) < 0.9 ? new Vector3(0, 0, 1) : new Vector3(1, 0, 0);
    const e1 = new Vector3().crossVectors(ref, n).normalize();
    const e2 = new Vector3().crossVectors(n, e1).normalize();
    basisE1 = { x: e1.x, y: e1.y, z: e1.z };
    basisE2 = { x: e2.x, y: e2.y, z: e2.z };
  }

  const projectPoint = (p: Vector3Like): Vector3Like => {
    if (!planeNormal) return p;
    const d = signedPlaneDistance(p.x, p.y, p.z, planeNormal, planeOrigin);
    return {
      x: p.x - d * planeNormal.x,
      y: p.y - d * planeNormal.y,
      z: p.z - d * planeNormal.z,
    };
  };

  // Projected sink centers, precomputed once; a no-op when no frame is active.
  const sinkCenterById = new Map<string, Vector3Like>();
  for (const sink of options.sinks) {
    sinkCenterById.set(sink.id, projectPoint(sink.position));
  }
  const centerOf = (sink: SemanticShellSinkDescriptor<Node>): Vector3Like =>
    sinkCenterById.get(sink.id) ?? sink.position;

  const axisFor = (nodeId: string, sinkId: string) => {
    let hash = 2166136261;
    for (const char of `${sinkId}:${nodeId}`) {
      hash ^= char.charCodeAt(0);
      hash = Math.imul(hash, 16777619);
    }
    const angle = ((hash >>> 0) / 0xffffffff) * Math.PI * 2;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    if (basisE1 && basisE2) {
      return {
        x: c * basisE1.x + s * basisE2.x,
        y: c * basisE1.y + s * basisE2.y,
        z: c * basisE1.z + s * basisE2.z,
      };
    }
    return { x: c, y: s, z: 0 };
  };

  const constrainRadially = (
    node: Node,
    center: Vector3Like,
    sinkId: string,
    targetRadius: number,
    keepInside: boolean,
  ) => {
    const mutableNode = node as Node & { x?: number; y?: number; z?: number };
    const x = node.x ?? 0;
    const y = node.y ?? 0;
    const z = node.z ?? 0;
    const dx = x - center.x;
    const dy = y - center.y;
    const dz = z - center.z;
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const violates = keepInside ? distance > targetRadius : distance < targetRadius;
    if (!violates) return;

    const axis = distance > 1e-6
      ? { x: dx / distance, y: dy / distance, z: dz / distance }
      : axisFor(options.getNodeId(node), sinkId);
    mutableNode.x = center.x + axis.x * targetRadius;
    mutableNode.y = center.y + axis.y * targetRadius;
    mutableNode.z = center.z + axis.z * targetRadius;

    const vx = node.vx ?? 0;
    const vy = node.vy ?? 0;
    const vz = node.vz ?? 0;
    const radialVelocity = vx * axis.x + vy * axis.y + vz * axis.z;
    // Do not preserve momentum that would immediately cross the boundary again.
    const crossesBoundary = keepInside ? radialVelocity > 0 : radialVelocity < 0;
    if (!crossesBoundary) return;
    node.vx = vx - radialVelocity * axis.x;
    node.vy = vy - radialVelocity * axis.y;
    node.vz = vz - radialVelocity * axis.z;
  };

  const nodeRadius = (node: Node) =>
    Math.max(4, Number((node as { scale?: number }).scale ?? 1) * NODE_RADIUS_BASE);

  const constrain = () => {
    if (options.enabled === false || options.sinks.length === 0) return;
    if (typeof options.getNodesInfluencedBySink !== "function") return;
    const mapping = resolveSemanticShellRadiusMapping(options.mapping);

    const applyMembershipBounds = () => {
      for (const sink of options.sinks) {
        const members = options.getNodesInfluencedBySink!(sink.id);
        const hasMembers = !!members && members.length > 0;
        const { radius } = resolveSemanticShellSinkRadius(sink, mapping);
        const center = centerOf(sink);
        for (const [nodeId, node] of nodeById) {
          if (node.fx !== undefined || node.fy !== undefined || node.fz !== undefined) continue;
          const w = getNodeInfluenceSigned(nodeId, sink.id);
          if (w > 0) {
            constrainRadially(node, center, sink.id, Math.max(0, radius - INNER_PADDING), true);
          } else if (w < 0) {
            constrainRadially(node, center, sink.id, radius * RIM_MARGIN + INNER_PADDING, false);
          } else if (hasMembers) {
            constrainRadially(node, center, sink.id, radius * RIM_MARGIN + INNER_PADDING, false);
          }
        }
      }
    };

    const separateMembers = () => {
      for (const sink of options.sinks) {
        const members = options.getNodesInfluencedBySink!(sink.id) ?? [];
        for (let i = 0; i < members.length; i += 1) {
          const left = nodeById.get(members[i]!);
          if (!left || left.fx !== undefined || left.fy !== undefined || left.fz !== undefined) continue;
          for (let j = i + 1; j < members.length; j += 1) {
            const right = nodeById.get(members[j]!);
            if (!right || right.fx !== undefined || right.fy !== undefined || right.fz !== undefined) continue;
            const dx = (right.x ?? 0) - (left.x ?? 0);
            const dy = (right.y ?? 0) - (left.y ?? 0);
            const dz = (right.z ?? 0) - (left.z ?? 0);
            const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
            const minimum = nodeRadius(left) + nodeRadius(right) + PACKING_GAP;
            if (distance >= minimum) continue;
            const axis = distance > 1e-6
              ? { x: dx / distance, y: dy / distance, z: dz / distance }
              : axisFor(`${options.getNodeId(left)}:${options.getNodeId(right)}`, sink.id);
            const correction = (minimum - distance) / 2;
            const mutableLeft = left as Node & { x?: number; y?: number; z?: number };
            const mutableRight = right as Node & { x?: number; y?: number; z?: number };
            mutableLeft.x = (left.x ?? 0) - axis.x * correction;
            mutableLeft.y = (left.y ?? 0) - axis.y * correction;
            mutableLeft.z = (left.z ?? 0) - axis.z * correction;
            mutableRight.x = (right.x ?? 0) + axis.x * correction;
            mutableRight.y = (right.y ?? 0) + axis.y * correction;
            mutableRight.z = (right.z ?? 0) + axis.z * correction;
          }
        }
      }
    };

    // Alternating projections stabilize the intersection of membership regions. The final
    // membership pass is deliberately last: visual set truth wins over soft D3 forces.
    for (let iteration = 0; iteration < CONSTRAINT_ITERATIONS; iteration += 1) {
      applyMembershipBounds();
      separateMembers();
    }
    applyMembershipBounds();
  };

  const force: D3Force<Node> = (alpha: number) => {
    if (options.enabled === false) return;
    if (options.sinks.length === 0) return;
    if (typeof options.getNodesInfluencedBySink !== "function") return;

    const mapping = resolveSemanticShellRadiusMapping(options.mapping);
    const alphaScale = Math.max(ALPHA_FLOOR, alpha);

    interface Contribution {
      w: number;
      position: Vector3Like;
      radius: number;
    }
    const contributionsByNode = new Map<Node, Contribution[]>();

    for (const sink of options.sinks) {
      const influencedIds = options.getNodesInfluencedBySink(sink.id);
      if (!influencedIds || influencedIds.length === 0) continue;
      const { radius } = resolveSemanticShellSinkRadius(sink, mapping);
      const center = centerOf(sink);

      for (const nodeId of influencedIds) {
        const node = nodeById.get(nodeId);
        if (!node) continue;
        if (node.fx !== undefined || node.fy !== undefined || node.fz !== undefined) continue;

        const w = MathUtils.clamp(getNodeInfluenceSigned(nodeId, sink.id), 0, 1);
        if (w <= 0) continue;

        let contributions = contributionsByNode.get(node);
        if (!contributions) {
          contributions = [];
          contributionsByNode.set(node, contributions);
        }
        contributions.push({ w, position: center, radius });
      }
    }

    for (const [node, contributions] of contributionsByNode.entries()) {
      let W = 0, cx = 0, cy = 0, cz = 0, ringSum = 0, radiusSum = 0;
      for (const c of contributions) {
        W += c.w;
        cx += c.w * c.position.x;
        cy += c.w * c.position.y;
        cz += c.w * c.position.z;
        // Squared falloff (center-bias): captured nodes sit deeper inside the disc, not
        // just on the rim (mid match w=0.5 targets 0.25·R; top match w=1 dives to the core).
        const rimFraction = (1 - c.w) * (1 - c.w);
        ringSum += c.w * c.radius * rimFraction;
        radiusSum += c.w * c.radius;
      }
      if (W <= 0) continue;

      // Pure 3D pull toward the (projected) weighted centroid; sink centers are on
      // the plane and nodes are kept on it by the always-last plane constraint.
      const px = cx / W;
      const py = cy / W;
      const pz = cz / W;
      const meanRadius = radiusSum / W;
      const targetR = Math.max(CORE_EXCLUSION * meanRadius, ringSum / W);

      const x = node.x ?? 0, y = node.y ?? 0, z = node.z ?? 0;
      const vx = node.vx ?? 0, vy = node.vy ?? 0, vz = node.vz ?? 0;

      const dx = px - x;
      const dy = py - y;
      const dz = pz - z;
      const r = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (!Number.isFinite(r) || r === 0) continue;

      const ux = dx / r, uy = dy / r, uz = dz / r;
      const vRadial = vx * ux + vy * uy + vz * uz;

      const e = r - targetR;
      const captureGain = Math.min(1, W);
      const mass = massFromEdgeCount((node as { edgeCount?: number }).edgeCount ?? 0);
      const { kp, kd } = criticalSpring(K_P, mass);
      const aRadial = ((kp * e - kd * vRadial) / mass) * captureGain;

      let ax = aRadial * ux, ay = aRadial * uy, az = aRadial * uz;
      const len = Math.sqrt(ax * ax + ay * ay + az * az);
      if (!Number.isFinite(len) || len === 0) continue;
      const cap = len > A_MAX ? A_MAX / len : 1;

      // Delivered radial velocity change this tick (accel is purely radial, so the
      // component-wise A_MAX/alphaScale scaling collapses to a scalar along û).
      const deliveredRadial = alphaScale * aRadial * cap;

      // Discrete overshoot guard: unit-dt Euler + A_MAX braking can punch a node past its
      // target. Single-sink caps the inward step at e = r - targetR; multi-sink caps via
      // v^2 <= 2*A_MAX*r so it reaches the weighted centroid without overshooting.
      const allowedInward =
        contributions.length === 1
          ? Math.max(0, e)
          : Math.min(r, Math.sqrt(2 * A_MAX * r));
      let radialStep = deliveredRadial;
      const maxInwardStep = allowedInward - vRadial;
      if (deliveredRadial > maxInwardStep) radialStep = maxInwardStep;

      node.vx = vx + radialStep * ux;
      node.vy = vy + radialStep * uy;
      node.vz = vz + radialStep * uz;
    }

    // Extrusion pass: sink discs must not contain non-members. w>0 captured (pull pass
    // owns it, skip); w<0 rejected (extrude by K_OUT*|w|); w=0 unscored (extrude at
    // K_OUT*0.5, once the sink has >=1 positive member, to avoid a mass-ejection jolt).
    for (const sink of options.sinks) {
      const influencedIds = options.getNodesInfluencedBySink(sink.id);
      const hasMembers = !!influencedIds && influencedIds.length > 0;

      const { radius } = resolveSemanticShellSinkRadius(sink, mapping);
      const targetOut = radius * RIM_MARGIN;
      // Active region extends to the halo ring (RIM_MARGIN·R), not just R, so the
      // spring keeps braking instead of letting the node coast off with outward velocity.
      const haloSq = targetOut * targetOut;
      const center = centerOf(sink);
      const sx = center.x;
      const sy = center.y;
      const sz = center.z;

      for (const [nodeId, node] of nodeById) {
        if (node.fx !== undefined || node.fy !== undefined || node.fz !== undefined) continue;

        const w = getNodeInfluenceSigned(nodeId, sink.id);
        if (w > 0) continue; // captured → pull owns it
        let gainScale: number;
        if (w < 0) {
          gainScale = Math.min(1, -w); // scored rejection depth
        } else {
          if (!hasMembers) continue; // unscored + no members yet → async gate
          gainScale = 0.5;
        }

        const x = node.x ?? 0, y = node.y ?? 0, z = node.z ?? 0;
        const dx = x - sx, dy = y - sy, dz = z - sz;
        const distSq = dx * dx + dy * dy + dz * dz;
        if (distSq >= haloSq) continue; // beyond the halo ring → early-out

        const r = Math.sqrt(distSq);
        // Degenerate center overlap: pick a deterministic outward axis. Only this
        // branch calls axisFor (allocates + hashes), so the common path stays
        // allocation-free in the hot loop.
        let ux: number, uy: number, uz: number;
        if (r > 1e-6) {
          ux = dx / r;
          uy = dy / r;
          uz = dz / r;
        } else {
          const fallback = axisFor(nodeId, sink.id);
          ux = fallback.x;
          uy = fallback.y;
          uz = fallback.z;
        }

        const vx = node.vx ?? 0, vy = node.vy ?? 0, vz = node.vz ?? 0;
        const vRadial = vx * ux + vy * uy + vz * uz; // + = already moving out
        const e = targetOut - r; // > 0 inside

        const mass = massFromEdgeCount((node as { edgeCount?: number }).edgeCount ?? 0);
        const { kp, kd } = criticalSpring(K_OUT * gainScale, mass);
        const aRadial = (kp * e - kd * vRadial) / mass; // outward-positive

        // Discrete-stability clamp (extrusion twin of the capture overshoot guard):
        // bound the outward velocity to [0, e] so the node never overshoots past the
        // halo or reverses inward through the sink centre, and parks at RIM_MARGIN·R.
        const rawStep = alphaScale * MathUtils.clamp(aRadial, -A_MAX, A_MAX);
        const vNew = MathUtils.clamp(vRadial + rawStep, 0, e);
        const step = vNew - vRadial;
        node.vx = vx + step * ux;
        node.vy = vy + step * uy;
        node.vz = vz + step * uz;
      }
    }
  };

  force.initialize = (nextNodes: Node[]) => {
    nodeById = new Map(nextNodes.map((n) => [options.getNodeId(n), n]));
  };
  force.constrain = constrain;

  return force;
};
