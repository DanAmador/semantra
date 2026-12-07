import {
  seedsTerritory,
  TERRITORY_MAX_REACH_SCREEN_FRACTION,
  TERRITORY_PICK_REACH,
} from "./territoryLook";

const STRIDE = 4;
const MIN_CLIP_W = 1e-3;

interface SeedBuffers {
  /** Node pool layout: x, y, z, opacity per slot. */
  positions: Float32Array;
  /** Group index per slot; negative means no territory. */
  slotGroups: Float32Array;
  /** 1 for a slot that seeds although its node is hidden: a member a fold hides (`seedsTerritory`). */
  slotKeeps?: Uint8Array;
  /** Slots to scan (the pool's high-water mark). */
  slotCount: number;
  /** projection x view x model, column-major (a three.js `Matrix4.elements`). */
  viewProjection: ArrayLike<number>;
  /** projectionMatrix.elements[5]: world-to-screen scale at depth w is this / w. */
  projectionScaleY: number;
  /** Territory reach in world units. */
  radius: number;
}

export interface TerritoryPickInput extends SeedBuffers {
  /** Canvas size in CSS pixels. */
  viewport: { width: number; height: number };
  /** Cursor in CSS pixels from the canvas's top-left corner. */
  pointer: { x: number; y: number };
}

export interface TerritoryPick {
  group: number;
  slot: number;
  /** Normalized distance to the nearest node's reach (1 = at the reach). */
  distance: number;
}

/**
 * The territory under the cursor, found on the CPU with the shader's own
 * metric: each visible node's distance to the cursor over its projected reach,
 * nearest wins. One pass over the nodes, run only when the cursor or camera
 * moved, so hover costs no raycast and no GPU read-back.
 */
export const pickTerritoryGroup = (input: TerritoryPickInput): TerritoryPick | null => {
  const { positions, slotGroups, slotKeeps, slotCount, viewProjection: e, projectionScaleY, radius, viewport, pointer } = input;
  if (viewport.width <= 0 || viewport.height <= 0 || radius <= 0) return null;
  const halfHeight = viewport.height / 2;
  const maxReachPx = TERRITORY_MAX_REACH_SCREEN_FRACTION * viewport.height;

  let best: TerritoryPick | null = null;
  for (let slot = 0; slot < slotCount; slot += 1) {
    const group = slotGroups[slot]!;
    if (!(group >= 0)) continue;
    const o = slot * STRIDE;
    if (!seedsTerritory(positions[o + 3]!, slotKeeps?.[slot] === 1)) continue;
    const x = positions[o]!;
    const y = positions[o + 1]!;
    const z = positions[o + 2]!;
    const w = e[3]! * x + e[7]! * y + e[11]! * z + e[15]!;
    if (w <= MIN_CLIP_W) continue;
    const ndcX = (e[0]! * x + e[4]! * y + e[8]! * z + e[12]!) / w;
    const ndcY = (e[1]! * x + e[5]! * y + e[9]! * z + e[13]!) / w;
    const reachPx = Math.min(maxReachPx, (radius * projectionScaleY * halfHeight) / w);
    if (!(reachPx > 0)) continue;
    const sx = (ndcX * 0.5 + 0.5) * viewport.width;
    const sy = (0.5 - ndcY * 0.5) * viewport.height;
    const distance = Math.hypot(pointer.x - sx, pointer.y - sy) / reachPx;
    if (distance < TERRITORY_PICK_REACH && (best === null || distance < best.distance)) {
      best = { group, slot, distance };
    }
  }
  return best;
};

/**
 * The widest any visible node's territory reaches on screen, in field pixels
 * (`pxPerNdc` = field pixels per NDC unit). Sizes the jump flood: its first
 * jump only has to cover this, not the whole field.
 */
export const maxSeedRadiusPx = (input: SeedBuffers & { pxPerNdc: number }): number => {
  const { positions, slotGroups, slotKeeps, slotCount, viewProjection: e, projectionScaleY, radius, pxPerNdc } = input;
  const cap = TERRITORY_MAX_REACH_SCREEN_FRACTION * 2 * pxPerNdc;
  let minW = Number.POSITIVE_INFINITY;
  for (let slot = 0; slot < slotCount; slot += 1) {
    if (!(slotGroups[slot]! >= 0)) continue;
    const o = slot * STRIDE;
    if (!seedsTerritory(positions[o + 3]!, slotKeeps?.[slot] === 1)) continue;
    const w = e[3]! * positions[o]! + e[7]! * positions[o + 1]! + e[11]! * positions[o + 2]! + e[15]!;
    if (w > MIN_CLIP_W && w < minW) minW = w;
  }
  if (!Number.isFinite(minW) || radius <= 0) return 0;
  return Math.min(cap, (radius * projectionScaleY * pxPerNdc) / minW);
};
