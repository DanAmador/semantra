import type { Vector3Like } from "three";

export interface BranchChild {
  id: string;
  degree: number;
}

export interface BranchSector {
  direction: Vector3Like;
  weight: number;
  radius: number;
}

const normalize = (v: Vector3Like): Vector3Like => {
  const length = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / length, y: v.y / length, z: v.z / length };
};

/** Stable degree-weighted Fibonacci placement: uses each child's angular-quota
 *  midpoint so adding a lower-priority child doesn't randomize existing directions. */
export const planBranchSectors = ({
  parentId: _parentId,
  children,
  dimensionality,
  grouping = "degree",
}: {
  parentId: string;
  children: readonly BranchChild[];
  dimensionality: 2 | 3;
  grouping?: "degree";
}): Map<string, BranchSector> => {
  void _parentId;
  void grouping; // reserved for future relationship-embedding ordering, not physics
  const ordered = [...children].sort((a, b) => b.degree - a.degree || a.id.localeCompare(b.id));
  const total = ordered.reduce((sum, child) => sum + Math.max(1, child.degree), 0) || 1;
  const radius = Math.min(720, Math.max(220, 220 + 24 * Math.sqrt(ordered.length)));
  const golden = Math.PI * (3 - Math.sqrt(5));
  const result = new Map<string, BranchSector>();
  let cursor = 0;
  for (const child of ordered) {
    const weight = Math.max(1, child.degree);
    const fraction = weight / total;
    const t = cursor + fraction / 2;
    cursor += fraction;
    const theta = golden * ordered.length * t;
    const z = dimensionality === 3 ? 1 - 2 * t : 0;
    const radial = Math.sqrt(Math.max(0, 1 - z * z));
    result.set(child.id, {
      direction: normalize({ x: Math.cos(theta) * radial, y: Math.sin(theta) * radial, z }),
      weight,
      radius,
    });
  }
  return result;
};
