import { Matrix4 } from "three";
import { describe, expect, it } from "vitest";

import { TerritoryField } from "./territoryField";
import { seedsTerritory, TERRITORY_MIN_SEED_OPACITY } from "./territoryLook";
import { NAME_ANCHOR_STRIDE, measureNameAnchors } from "./territoryNameAnchors";
import { maxSeedRadiusPx, pickTerritoryGroup } from "./territoryPick";
import { snapshotForRecolor } from "./territoryRecolor";
import { SEED_VERTEX_SHADER } from "./territoryShaders";
import { buildSpatialAdjacency } from "./territorySpatial";

/**
 * A folded Group keeps its FULL territory (owner ruling 2026-10-27, ticket
 * semantra/supernodes/045): the members a fold hides behind their hub fade to opacity 0, and would
 * seed nothing, so the territory would shrink to the hub. A slot kept by the fold seeds anyway, in
 * the shader and in every CPU reader of the seeds.
 */

describe("seedsTerritory: the one rule", () => {
  it("lets a drawn node seed, a hidden one not, and a kept one always", () => {
    expect(seedsTerritory(1, false)).toBe(true);
    expect(seedsTerritory(TERRITORY_MIN_SEED_OPACITY, false)).toBe(true);
    expect(seedsTerritory(TERRITORY_MIN_SEED_OPACITY / 2, false)).toBe(false);
    expect(seedsTerritory(0, false)).toBe(false);
    expect(seedsTerritory(0, true)).toBe(true);
    expect(seedsTerritory(1, true)).toBe(true);
  });
});

// Slot 0 is a hub, drawn; slots 1 to 3 are members the fold hides (opacity 0), at 30 world units
// apart so each has its own corner of the territory; slot 4 is hidden by another Query.
const POSITIONS = new Float32Array([
  0, 0, 0, 1,
  30, 0, 0, 0,
  -30, 0, 0, 0,
  0, 30, 0, 0,
  0, -30, 0, 0,
]);
const GROUPS = new Float32Array([0, 0, 0, 0, 0]);
const KEEPS = new Uint8Array([0, 1, 1, 1, 0]);

describe("the CPU readers of the seeds keep a folded Group's hidden members", () => {
  const flat = (pointer: { x: number; y: number }, slotKeeps?: Uint8Array) => ({
    positions: POSITIONS,
    slotGroups: GROUPS,
    ...(slotKeeps ? { slotKeeps } : {}),
    slotCount: 5,
    viewProjection: new Matrix4().makeScale(0.01, 0.01, 0.01).elements,
    projectionScaleY: 0.01,
    radius: 10,
    viewport: { width: 200, height: 200 },
    pointer,
  });

  it("picks the territory under a hidden member's corner, and not one hidden by another Query", () => {
    // A hidden member's screen spot: world (30, 0) is 30 px right of the centre.
    expect(pickTerritoryGroup(flat({ x: 130, y: 100 }))).toBeNull();
    expect(pickTerritoryGroup(flat({ x: 130, y: 100 }, KEEPS))?.group).toBe(0);
    // Slot 4 is not kept: its corner (world (0, -30), 30 px below the centre) is empty.
    expect(pickTerritoryGroup(flat({ x: 100, y: 130 }, KEEPS))).toBeNull();
  });

  it("counts a hidden member in the widest reach the flood must cover", () => {
    const base = { positions: POSITIONS, slotGroups: GROUPS, slotCount: 5, viewProjection: new Matrix4().elements, projectionScaleY: 1, radius: 5, pxPerNdc: 100 };
    // Identity projection, so w = 1 for every slot: only the hub counts, then all kept slots too (same w).
    expect(maxSeedRadiusPx(base)).toBeGreaterThan(0);
    const onlyHidden = { ...base, positions: new Float32Array([0, 0, 0, 0, 0, 0, 0, 0]), slotGroups: new Float32Array([0, 0]), slotCount: 2 };
    expect(maxSeedRadiusPx(onlyHidden)).toBe(0);
    expect(maxSeedRadiusPx({ ...onlyHidden, slotKeeps: new Uint8Array([0, 1]) })).toBeGreaterThan(0);
  });

  it("places a Group's name over all its members, not just the hub", () => {
    const hubOnly = measureNameAnchors({ positions: POSITIONS, groupOfSlot: GROUPS, slotCount: 5, groupCount: 1, pad: 0 });
    expect(hubOnly[4]).toBe(1);
    const kept = measureNameAnchors({ positions: POSITIONS, groupOfSlot: GROUPS, slotKeeps: KEEPS, slotCount: 5, groupCount: 1, pad: 0 });
    expect(kept.subarray(0, NAME_ANCHOR_STRIDE)[4]).toBe(4);
    // The hub and the three kept members (30 east, 30 west, 30 north): the centre moves off the hub.
    expect(kept[0]).toBeCloseTo(0, 5);
    expect(kept[1]).toBeCloseTo(7.5, 5);
  });

  it("makes two Groups neighbours through a hidden member that reaches the other", () => {
    // Group 0: a drawn hub far from group 1 and a hidden member next to it.
    const positions = new Float32Array([0, 0, 0, 1, 95, 0, 0, 0, 100, 0, 0, 1]);
    const slotGroups = new Float32Array([0, 0, 1]);
    const radius = 10;
    const without = buildSpatialAdjacency({ positions, slotGroups, slotCount: 3, groupCount: 2, radius });
    expect(without).toEqual([[], []]);
    const kept = buildSpatialAdjacency({ positions, slotGroups, slotKeeps: new Uint8Array([0, 1, 0]), slotCount: 3, groupCount: 2, radius });
    expect(kept).toEqual([[1], [0]]);
  });

  it("copies the keeps into a recolour's snapshot, so the layout can move on under it", () => {
    const live = new Uint8Array([0, 1, 1, 1, 0, 1]);
    const snapshot = snapshotForRecolor({
      positions: POSITIONS,
      slotGroups: GROUPS,
      slotKeeps: live,
      slotCount: 5,
      radius: 10,
      groupKeys: ["f:a"],
      graphAdjacency: [[]],
      previousHueByKey: new Map(),
    });
    expect(Array.from(snapshot.slotKeeps!)).toEqual([0, 1, 1, 1, 0]);
    live[1] = 0;
    expect(snapshot.slotKeeps![1]).toBe(1);
  });
});

describe("the GPU field keeps them too", () => {
  it("writes a kept slot into the seed attribute's third component and into slotKeeps", () => {
    const field = new TerritoryField(8);
    field.writeSlotGroups(
      5,
      (slot) => (slot === 4 ? -1 : 2),
      (slot) => slot === 1 || slot === 2 || slot === 4
    );
    expect(Array.from(field.slotKeeps.slice(0, 6))).toEqual([0, 1, 1, 0, 0, 0]);
    const seeds = (field as unknown as { seedAttribute: { array: Float32Array } }).seedAttribute.array;
    expect([seeds[1 * 3 + 2], seeds[2 * 3 + 2], seeds[3 * 3 + 2], seeds[4 * 3 + 2]]).toEqual([1, 1, 0, 0]);
    // A slot with no territory is never kept; a slot past the count is let go.
    field.writeSlotGroups(2, () => 1);
    expect(Array.from(field.slotKeeps.slice(0, 6))).toEqual([0, 0, 0, 0, 0, 0]);
    field.dispose();
  });

  it("grows its keeps with the pool, old ones kept", () => {
    const field = new TerritoryField(4);
    field.writeSlotGroups(4, () => 0, (slot) => slot === 3);
    const before = field.slotKeeps;
    field.ensureCapacity(16);
    expect(field.slotKeeps.length).toBe(16);
    expect(field.slotKeeps).not.toBe(before);
    expect(field.slotKeeps[3]).toBe(1);
    field.dispose();
  });

  it("lets the seed shader draw a kept slot whatever its opacity", () => {
    expect(SEED_VERTEX_SHADER).toContain("bool kept = position.z > 0.5;");
    expect(SEED_VERTEX_SHADER).toContain("(node.w < uMinOpacity && !kept)");
  });
});
