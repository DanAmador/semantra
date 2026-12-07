import { TERRITORY_MIN_SEED_OPACITY } from "./territoryLook";

const STRIDE = 4;
/** Cell indices are packed into one safe integer: 17 bits per axis. */
const AXIS_OFFSET = 1 << 16;
const AXIS_SPAN = 1 << 17;
/** Slots placed in the grid between yields. */
const PLACE_CHUNK = 512;
/** Group-pair visits between yields, so one step stays well under a millisecond even in dense cells. */
const PAIR_CHUNK = 4096;
/** Half of the 27-cell neighbourhood (plus the cell itself): each cell pair is visited once. */
const HALF_NEIGHBOURHOOD: ReadonlyArray<readonly [number, number, number]> = (() => {
  const offsets: Array<[number, number, number]> = [];
  for (let dz = -1; dz <= 1; dz += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const order = dz * 9 + dy * 3 + dx;
        if (order >= 0) offsets.push([dx, dy, dz]);
      }
    }
  }
  return offsets;
})();

export interface SpatialAdjacencyInput {
  /** Node pool layout: x, y, z, opacity per slot. */
  positions: Float32Array;
  /** Group index per slot; negative means no territory. */
  slotGroups: Float32Array;
  /** 1 for a slot that seeds although its node is hidden: a member a fold hides (`seedsTerritory`). */
  slotKeeps?: Uint8Array;
  slotCount: number;
  groupCount: number;
  /** Territory reach in world units. */
  radius: number;
  minOpacity?: number;
}

/** Optional counters, for tests and benchmarks. */
export interface SpatialAdjacencyStats {
  distanceChecks: number;
}

const cellIndex = (value: number, cellSize: number): number =>
  Math.min(AXIS_OFFSET - 1, Math.max(-AXIS_OFFSET, Math.floor(value / cellSize))) + AXIS_OFFSET;

const cellKey = (ix: number, iy: number, iz: number): number => ix + iy * AXIS_SPAN + iz * AXIS_SPAN * AXIS_SPAN;

/** Which eighth of its cell a point falls in (0..7). */
const octantOf = (x: number, y: number, z: number, cellSize: number): number => {
  const half = cellSize / 2;
  const bit = (value: number) => (Math.floor(value / half) & 1);
  return bit(x) | (bit(y) << 1) | (bit(z) << 2);
};

interface Cell {
  ix: number;
  iy: number;
  iz: number;
  /** Groups present in the cell, and for each up to 8 sample slots (one per octant). */
  groups: number[];
  samples: number[][];
  octants: number[];
}

/**
 * Which groups touch in space, as a generator that yields between chunks so a
 * caller can spread the work across idle time (`territoryRecolor.ts`). The
 * value it returns is the adjacency: symmetric, sorted, no duplicates.
 *
 * A and B are neighbours when a node of A lies within twice the reach of a
 * node of B, which is when their territories can meet. The grid's cells are
 * that size, so only the 27 cells around a cell can hold a contact (each cell
 * pair is visited once, from one side). Work stays bounded in dense cells:
 * each group keeps at most one sample node per octant of a cell (8 at most),
 * each pair of groups is checked sample against sample, and a pair once linked
 * is never checked again. It yields every few thousand pair visits. Samples are real nodes, so a link is never
 * false; a barely-touching pair can occasionally be missed in a very dense
 * cell, which only means those two may share a hue.
 */
export function* spatialAdjacencySteps(
  {
    positions,
    slotGroups,
    slotKeeps,
    slotCount,
    groupCount,
    radius,
    minOpacity = TERRITORY_MIN_SEED_OPACITY,
  }: SpatialAdjacencyInput,
  stats?: SpatialAdjacencyStats,
): Generator<void, number[][], void> {
  const sets = Array.from({ length: groupCount }, () => new Set<number>());
  const contact = 2 * radius;
  if (!(contact > 0) || !Number.isFinite(contact)) return sets.map(() => []);
  const contactSquared = contact * contact;
  // linked[a * groupCount + b]: already known to touch, never checked again.
  const linked = new Uint8Array(groupCount * groupCount);

  const cells = new Map<number, Cell>();
  for (let slot = 0; slot < slotCount; slot += 1) {
    if (slot > 0 && slot % PLACE_CHUNK === 0) yield;
    const group = slotGroups[slot]!;
    if (!(group >= 0) || group >= groupCount) continue;
    const o = slot * STRIDE;
    if (positions[o + 3]! < minOpacity && slotKeeps?.[slot] !== 1) continue;
    const x = positions[o]!;
    const y = positions[o + 1]!;
    const z = positions[o + 2]!;
    const ix = cellIndex(x, contact);
    const iy = cellIndex(y, contact);
    const iz = cellIndex(z, contact);
    const key = cellKey(ix, iy, iz);
    let cell = cells.get(key);
    if (!cell) {
      cell = { ix, iy, iz, groups: [], samples: [], octants: [] };
      cells.set(key, cell);
    }
    const octant = 1 << octantOf(x, y, z, contact);
    let at = cell.groups.indexOf(group);
    if (at === -1) {
      at = cell.groups.length;
      cell.groups.push(group);
      cell.samples.push([]);
      cell.octants.push(0);
    }
    if (cell.octants[at]! & octant) continue;
    cell.octants[at]! |= octant;
    cell.samples[at]!.push(slot);
  }

  const touches = (a: readonly number[], b: readonly number[]): boolean => {
    for (const slotA of a) {
      const pa = slotA * STRIDE;
      const x = positions[pa]!;
      const y = positions[pa + 1]!;
      const z = positions[pa + 2]!;
      for (const slotB of b) {
        const pb = slotB * STRIDE;
        const dx = positions[pb]! - x;
        const dy = positions[pb + 1]! - y;
        const dz = positions[pb + 2]! - z;
        if (stats) stats.distanceChecks += 1;
        if (dx * dx + dy * dy + dz * dz <= contactSquared) return true;
      }
    }
    return false;
  };

  let work = 0;
  for (const cell of cells.values()) {
    for (const [dx, dy, dz] of HALF_NEIGHBOURHOOD) {
      const same = dx === 0 && dy === 0 && dz === 0;
      const other = same ? cell : cells.get(cellKey(cell.ix + dx, cell.iy + dy, cell.iz + dz));
      if (!other) continue;
      for (let i = 0; i < cell.groups.length; i += 1) {
        const groupA = cell.groups[i]!;
        for (let j = same ? i + 1 : 0; j < other.groups.length; j += 1) {
          work += 1;
          if (work % PAIR_CHUNK === 0) yield;
          const groupB = other.groups[j]!;
          if (groupA === groupB || linked[groupA * groupCount + groupB]) continue;
          if (touches(cell.samples[i]!, other.samples[j]!)) {
            linked[groupA * groupCount + groupB] = 1;
            linked[groupB * groupCount + groupA] = 1;
            sets[groupA]!.add(groupB);
            sets[groupB]!.add(groupA);
          }
        }
      }
    }
  }
  return sets.map((set) => [...set].sort((a, b) => a - b));
}

/** {@link spatialAdjacencySteps}, run to the end in one go. */
export const buildSpatialAdjacency = (input: SpatialAdjacencyInput, stats?: SpatialAdjacencyStats): number[][] => {
  const steps = spatialAdjacencySteps(input, stats);
  let next = steps.next();
  while (!next.done) next = steps.next();
  return next.value;
};
