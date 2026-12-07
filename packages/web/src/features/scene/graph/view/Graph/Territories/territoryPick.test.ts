import { Matrix4, PerspectiveCamera } from "three";
import { describe, expect, it } from "vitest";

import { maxSeedRadiusPx, pickTerritoryGroup, type TerritoryPickInput } from "./territoryPick";

interface Seed {
  at: readonly [number, number, number];
  group: number;
  opacity?: number;
}

const buffers = (seeds: readonly Seed[]) => {
  const positions = new Float32Array(Math.max(1, seeds.length) * 4);
  const slotGroups = new Float32Array(Math.max(1, seeds.length));
  seeds.forEach(({ at, group, opacity = 1 }, i) => {
    positions.set([at[0], at[1], at[2], opacity], i * 4);
    slotGroups[i] = group;
  });
  return { positions, slotGroups, slotCount: seeds.length };
};

/** A flat camera: world x/y in [-100, 100] fills a 200 x 200 px viewport. */
const flat = (seeds: readonly Seed[], pointer: { x: number; y: number }, radius = 10): TerritoryPickInput => {
  const viewProjection = new Matrix4().makeScale(0.01, 0.01, 0.01);
  return {
    ...buffers(seeds),
    viewProjection: viewProjection.elements,
    projectionScaleY: 0.01,
    radius,
    viewport: { width: 200, height: 200 },
    pointer,
  };
};

describe("pickTerritoryGroup: which territory is under the cursor", () => {
  it("finds the territory whose node is within reach of the cursor", () => {
    const seeds = [{ at: [0, 0, 0] as const, group: 3 }];
    expect(pickTerritoryGroup(flat(seeds, { x: 105, y: 100 }))?.group).toBe(3);
  });

  it("finds nothing beyond the reach", () => {
    const seeds = [{ at: [0, 0, 0] as const, group: 3 }];
    expect(pickTerritoryGroup(flat(seeds, { x: 125, y: 100 }))).toBeNull();
  });

  it("maps screen y downwards (canvas pixels, top-left origin)", () => {
    // World +y is up; 50 world units up is 50 px above the centre.
    const seeds = [{ at: [0, 50, 0] as const, group: 1 }];
    expect(pickTerritoryGroup(flat(seeds, { x: 100, y: 50 }))?.group).toBe(1);
    expect(pickTerritoryGroup(flat(seeds, { x: 100, y: 150 }))).toBeNull();
  });

  it("picks the nearer node when two territories reach the cursor", () => {
    const seeds = [
      { at: [-6, 0, 0] as const, group: 0 },
      { at: [6, 0, 0] as const, group: 1 },
    ];
    expect(pickTerritoryGroup(flat(seeds, { x: 97, y: 100 }))?.group).toBe(0);
    expect(pickTerritoryGroup(flat(seeds, { x: 103, y: 100 }))?.group).toBe(1);
  });

  it("skips hidden nodes and nodes with no group", () => {
    const seeds = [
      { at: [0, 0, 0] as const, group: 2, opacity: 0 },
      { at: [1, 0, 0] as const, group: -1 },
    ];
    expect(pickTerritoryGroup(flat(seeds, { x: 100, y: 100 }))).toBeNull();
  });

  it("scales the reach with depth under a perspective camera, and ignores nodes behind it", () => {
    const camera = new PerspectiveCamera(60, 1, 0.1, 10_000);
    camera.position.set(0, 0, 100);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const viewProjection = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const input = (seeds: readonly Seed[], pointer: { x: number; y: number }): TerritoryPickInput => ({
      ...buffers(seeds),
      viewProjection: viewProjection.elements,
      projectionScaleY: camera.projectionMatrix.elements[5]!,
      radius: 5,
      viewport: { width: 400, height: 400 },
      pointer,
    });

    // A node 100 units away: 5 world units reach ~17 px (400 px tall at 60 degrees).
    const near = [{ at: [0, 0, 0] as const, group: 4 }];
    expect(pickTerritoryGroup(input(near, { x: 212, y: 200 }))?.group).toBe(4);
    expect(pickTerritoryGroup(input(near, { x: 225, y: 200 }))).toBeNull();

    // The same node pushed far back reaches fewer pixels.
    const far = [{ at: [0, 0, -900] as const, group: 4 }];
    expect(pickTerritoryGroup(input(far, { x: 212, y: 200 }))).toBeNull();

    // Behind the camera: never picked, even dead centre.
    const behind = [{ at: [0, 0, 200] as const, group: 5 }];
    expect(pickTerritoryGroup(input(behind, { x: 200, y: 200 }))).toBeNull();
  });
});

describe("maxSeedRadiusPx: the widest a territory can reach on screen", () => {
  it("is the nearest visible node's projected reach", () => {
    const camera = new PerspectiveCamera(60, 1, 0.1, 10_000);
    camera.position.set(0, 0, 100);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const viewProjection = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const { positions, slotGroups, slotCount } = buffers([
      { at: [0, 0, 0], group: 0 },
      { at: [0, 0, 50], group: 0 },
      { at: [0, 0, 90], group: 0, opacity: 0 },
      { at: [0, 0, 300], group: 0 },
    ]);
    const pxPerNdc = 200;
    const radius = maxSeedRadiusPx({
      positions,
      slotGroups,
      slotCount,
      viewProjection: viewProjection.elements,
      projectionScaleY: camera.projectionMatrix.elements[5]!,
      radius: 5,
      pxPerNdc,
    });
    // Nearest visible node sits 50 units away.
    expect(radius).toBeCloseTo((5 * camera.projectionMatrix.elements[5]!) / 50 * pxPerNdc, 3);
  });

  it("is zero with nothing to draw", () => {
    const { positions, slotGroups } = buffers([]);
    expect(
      maxSeedRadiusPx({
        positions,
        slotGroups,
        slotCount: 0,
        viewProjection: new Matrix4().elements,
        projectionScaleY: 1,
        radius: 5,
        pxPerNdc: 100,
      }),
    ).toBe(0);
  });
});
