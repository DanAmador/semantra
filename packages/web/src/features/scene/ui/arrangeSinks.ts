/**
 * Venn geometry from embedding space: maps the sink-overlap cosine matrix to desired
 * centre separations, then relaxes positions toward them. Pure and deterministic
 * (no Math.random) so the caller can trigger it explicitly without fighting drags.
 */
import { MathUtils, type Vector3Like } from "three";

import { projectPointOntoPlane } from "@/features/scene/graph/simulation/forces/planeConstraintForce";

export interface SinkLayoutNode {
  id: string;
  position: { x: number; y: number; z: number };
  radius: number;
}

/** Plane a frame-active arrangement relaxes onto. `normal` is a unit plane normal, `origin` any point on it. Omit for unconstrained 3D relaxation. */
export interface ArrangeSinksFrame {
  normal: Vector3Like;
  origin: Vector3Like;
}

const ITERATIONS = 60;
const STEP = 0.3;

/** Project `point` onto `frame`'s plane in place (mutates, reuses the shared helper). */
const projectInPlace = (
  point: { x: number; y: number; z: number },
  frame: ArrangeSinksFrame
): void => {
  const projected = projectPointOntoPlane(point, frame.normal, frame.origin);
  point.x = projected.x;
  point.y = projected.y;
  point.z = projected.z;
};

/** cosine → desired centre separation. ≤0.2 reads as unrelated, ≥0.8 as deep overlap. */
export const separationForOverlap = (cos: number, rA: number, rB: number): number => {
  const t = MathUtils.clamp((cos - 0.2) / 0.6, 0, 1);
  const disjoint = (rA + rB) * 1.15; // clear gap, halo-width apart
  const deepLens = Math.max(rA, rB) * 0.9; // strong overlap, not concentric
  return MathUtils.lerp(disjoint, deepLens, t);
};

/**
 * Gradient-free pairwise relaxation: nudges each pair along their centre line toward
 * the target separation, enforcing a hard minimum so pairs never collapse concentric.
 * Pinned ids never move; returns a fresh position for every sink.
 */
export const arrangeSinks = (
  sinks: readonly SinkLayoutNode[],
  matrix: ReadonlyMap<string, ReadonlyMap<string, number>>,
  pinnedIds: ReadonlySet<string> = new Set(),
  { frame = null }: { frame?: ArrangeSinksFrame | null } = {}
): Map<string, { x: number; y: number; z: number }> => {
  const positions = new Map<string, { x: number; y: number; z: number }>();
  const radii = new Map<string, number>();
  for (const s of sinks) {
    positions.set(s.id, { ...s.position });
    radii.set(s.id, s.radius);
  }
  if (sinks.length < 2) return positions;

  // Stable pair list (deterministic order): each unordered pair once.
  const ids = sinks.map((s) => s.id);
  const pairs: [string, string][] = [];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const cos = matrix.get(ids[i])?.get(ids[j]);
      if (cos !== undefined) pairs.push([ids[i], ids[j]]);
    }
  }

  for (let iter = 0; iter < ITERATIONS; iter++) {
    for (const [aId, bId] of pairs) {
      const a = positions.get(aId)!;
      const b = positions.get(bId)!;
      const rA = radii.get(aId)!;
      const rB = radii.get(bId)!;
      const cos = matrix.get(aId)!.get(bId)!;
      const target = separationForOverlap(cos, rA, rB);
      const hardMin = 0.5 * Math.max(rA, rB);

      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let dz = b.z - a.z;
      let sep = Math.sqrt(dx * dx + dy * dy + dz * dz);
      // Degenerate concentric overlap → deterministic +x axis.
      if (sep < 1e-6) {
        dx = 1;
        dy = 0;
        dz = 0;
        sep = 1;
      }
      const ux = dx / sep;
      const uy = dy / sep;
      const uz = dz / sep;

      const desired = Math.max(target, hardMin);
      const move = (STEP * (sep - desired)) / 2; // + = pull together, − = push apart

      const aPinned = pinnedIds.has(aId);
      const bPinned = pinnedIds.has(bId);
      // If one endpoint is pinned, the free one absorbs the whole correction.
      const aShare = aPinned ? 0 : bPinned ? move * 2 : move;
      const bShare = bPinned ? 0 : aPinned ? move * 2 : move;

      // Frame, when active, projects the result back onto its plane after each nudge.
      if (!aPinned) {
        a.x += ux * aShare;
        a.y += uy * aShare;
        a.z += uz * aShare;
        if (frame) projectInPlace(a, frame);
      }
      if (!bPinned) {
        b.x -= ux * bShare;
        b.y -= uy * bShare;
        b.z -= uz * bShare;
        if (frame) projectInPlace(b, frame);
      }
    }
  }

  return positions;
};
