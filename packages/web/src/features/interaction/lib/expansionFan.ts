import { Quaternion, Vector3 } from "three";

import type { ProjectionFrame } from "@/shared/types/simulation";

export type ExpansionFanItem = Readonly<{
  nodeId: string;
  relationshipKey: string;
  propertyId?: string;
  score?: number;
  sectorOrder?: number;
  sectorSalience?: number;
}>;

export type ExpansionFanTarget = Readonly<{
  nodeId: string;
  direction: Readonly<{ x: number; y: number; z: number }>;
}>;

export type ExpansionFanInput = Readonly<{
  parentId: string;
  items: readonly ExpansionFanItem[];
  dimensionality: 2 | 3;
  projectionFrame: ProjectionFrame | null;
}>;

const SECTOR_GAP = Math.PI / 36;

const compareItems = (left: ExpansionFanItem, right: ExpansionFanItem) => {
  const leftScored = Number.isFinite(left.score);
  const rightScored = Number.isFinite(right.score);
  if (leftScored !== rightScored) return leftScored ? -1 : 1;
  if (leftScored && rightScored && left.score !== right.score) {
    return (right.score ?? 0) - (left.score ?? 0);
  }
  return left.nodeId.localeCompare(right.nodeId);
};

const planeBasis = (frame: ProjectionFrame | null) => {
  if (!frame) return null;
  const normal = new Vector3(0, 0, 1).applyQuaternion(new Quaternion(...frame.quaternion));
  const reference = Math.abs(normal.z) < 0.9
    ? new Vector3(0, 0, 1)
    : new Vector3(1, 0, 0);
  const e1 = new Vector3().crossVectors(reference, normal).normalize();
  const e2 = new Vector3().crossVectors(normal, e1).normalize();
  return { e1, e2 };
};

/**
 * Deterministic relationship-sector fan. Scores only rank siblings inside a
 * sector; they never obscure the relationship category that brought a node in.
 */
export const planExpansionFan = ({
  items,
  dimensionality,
  projectionFrame,
}: ExpansionFanInput): ExpansionFanTarget[] => {
  if (items.length === 0) return [];
  const byRelationship = new Map<string, ExpansionFanItem[]>();
  for (const item of items) {
    const key = item.relationshipKey || "other";
    const group = byRelationship.get(key) ?? [];
    group.push(item);
    byRelationship.set(key, group);
  }

  const groups = Array.from(byRelationship.entries())
    .map(([key, group]) => [key, group.slice().sort(compareItems)] as const)
    .sort(([leftKey, left], [rightKey, right]) => {
      const leftOrder = Math.min(...left.map((item) => item.sectorOrder ?? Number.POSITIVE_INFINITY));
      const rightOrder = Math.min(...right.map((item) => item.sectorOrder ?? Number.POSITIVE_INFINITY));
      return leftOrder - rightOrder || leftKey.localeCompare(rightKey);
    });
  const gapBudget = Math.min(Math.PI, SECTOR_GAP * groups.length);
  const availableSpan = Math.PI * 2 - gapBudget;
  const sectorWeights = groups.map(([, group]) => {
    const salience = Math.max(0.75, Math.min(1.25, group[0]?.sectorSalience ?? 1));
    return Math.sqrt(group.length) * salience;
  });
  const totalWeight = sectorWeights.reduce((sum, weight) => sum + weight, 0);
  const basis = dimensionality === 2 ? planeBasis(projectionFrame) : null;
  const targets: ExpansionFanTarget[] = [];

  let sectorStart = 0;
  groups.forEach(([, group], groupIndex) => {
    const sectorSpan = availableSpan * (sectorWeights[groupIndex]! / totalWeight);
    group.forEach((item, itemIndex) => {
      const angle = sectorStart + (sectorSpan * (itemIndex + 0.5)) / group.length;
      const cosine = Math.cos(angle);
      const sine = Math.sin(angle);
      const direction = basis
        ? {
            x: cosine * basis.e1.x + sine * basis.e2.x,
            y: cosine * basis.e1.y + sine * basis.e2.y,
            z: cosine * basis.e1.z + sine * basis.e2.z,
          }
        : { x: cosine, y: sine, z: 0 };
      targets.push({ nodeId: item.nodeId, direction });
    });
    sectorStart += sectorSpan + SECTOR_GAP;
  });
  return targets;
};
