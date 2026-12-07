import { forceCollide as d3ForceCollide } from "d3-force-3d";
import { describe, expect, it } from "vitest";

import { createGridCollideForce } from "./gridCollideForce";

interface Body {
  index: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  r: number;
}

/** Deterministic pseudo-random in [0, 1). */
const det01 = (i: number, salt: number): number => {
  let h = (i * 2654435761 + salt * 40503) >>> 0;
  h ^= h >>> 15;
  h = (h * 2246822519) >>> 0;
  h ^= h >>> 13;
  return h / 0x100000000;
};

/**
 * Pairs of overlapping bodies, every pair far from every other, so each body touches at most
 * one other and the order pairs are visited in cannot change the result.
 */
const isolatedPairs = (pairs: number, dims: 2 | 3): Body[] => {
  const bodies: Body[] = [];
  for (let p = 0; p < pairs; p += 1) {
    const cx = (p % 10) * 500;
    const cy = Math.floor(p / 10) * 500;
    for (let k = 0; k < 2; k += 1) {
      const i = p * 2 + k;
      bodies.push({
        index: i,
        x: cx + det01(i, 1) * 10,
        y: cy + det01(i, 2) * 10,
        z: dims === 3 ? det01(i, 3) * 10 : 0,
        vx: det01(i, 4) - 0.5,
        vy: det01(i, 5) - 0.5,
        vz: dims === 3 ? det01(i, 6) - 0.5 : 0,
        r: 4 + det01(i, 7) * 8,
      });
    }
  }
  return bodies;
};

const clone = (bodies: Body[]): Body[] => bodies.map((body) => ({ ...body }));

/** d3-force-3d's collide as it runs: its typings leave out the random source and dimension count. */
interface D3Collide {
  (alpha: number): void;
  initialize: (nodes: Body[], random: () => number, dims: number) => void;
  strength: (value: number) => D3Collide;
  iterations: (value: number) => D3Collide;
}
const forceCollide = (radius: (body: Body) => number): D3Collide =>
  (d3ForceCollide as unknown as (radius: (body: Body) => number) => D3Collide)(radius);
const random = () => 0.5;

describe("createGridCollideForce", () => {
  it.each([2, 3] as const)("gives d3's collide velocities on isolated pairs in %iD", (dims) => {
    const bodies = isolatedPairs(40, dims);
    const expected = clone(bodies);
    const actual = clone(bodies);

    const d3 = forceCollide((body) => body.r).strength(0.9).iterations(1);
    d3.initialize(expected, random, dims);
    d3(1);

    const grid = createGridCollideForce<Body>((body) => body.r).strength(0.9).iterations(1);
    grid.initialize(actual, random, dims);
    grid(1);

    actual.forEach((body, i) => {
      expect(body.vx).toBeCloseTo(expected[i]!.vx, 10);
      expect(body.vy).toBeCloseTo(expected[i]!.vy, 10);
      expect(body.vz).toBeCloseTo(expected[i]!.vz, 10);
    });
    // The pairs did overlap, so something moved.
    expect(actual.some((body, i) => body.vx !== bodies[i]!.vx)).toBe(true);
  });

  it("finds every pair across a layout wide enough to fill the whole hash table", () => {
    // 3,000 pairs over a 3D lattice: every bucket is used, rows wrap past the table's end.
    const bodies: Body[] = [];
    for (let p = 0; p < 3000; p += 1) {
      const cx = (p % 15) * 300;
      const cy = (Math.floor(p / 15) % 15) * 300;
      const cz = Math.floor(p / 225) * 300;
      for (let k = 0; k < 2; k += 1) {
        const i = p * 2 + k;
        bodies.push({
          index: i,
          x: cx + det01(i, 1) * 10,
          y: cy + det01(i, 2) * 10,
          z: cz + det01(i, 3) * 10,
          vx: 0,
          vy: 0,
          vz: 0,
          r: 4 + det01(i, 7) * 8,
        });
      }
    }
    const expected = clone(bodies);
    const actual = clone(bodies);
    const d3 = forceCollide((body) => body.r).strength(0.9);
    d3.initialize(expected, random, 3);
    d3(1);
    const grid = createGridCollideForce<Body>((body) => body.r).strength(0.9);
    grid.initialize(actual, random, 3);
    grid(1);
    actual.forEach((body, i) => {
      expect(body.vx).toBeCloseTo(expected[i]!.vx, 10);
      expect(body.vy).toBeCloseTo(expected[i]!.vy, 10);
      expect(body.vz).toBeCloseTo(expected[i]!.vz, 10);
    });
  });

  it("separates a dense clump over a few ticks", () => {
    const bodies: Body[] = Array.from({ length: 400 }, (_, i) => ({
      index: i,
      x: det01(i, 1) * 40,
      y: det01(i, 2) * 40,
      z: det01(i, 3) * 40,
      vx: 0,
      vy: 0,
      vz: 0,
      r: 5,
    }));
    const grid = createGridCollideForce<Body>(5).strength(1).iterations(2);
    grid.initialize(bodies, random, 3);
    const overlaps = () => {
      let count = 0;
      for (let i = 0; i < bodies.length; i += 1) {
        for (let j = i + 1; j < bodies.length; j += 1) {
          const a = bodies[i]!;
          const b = bodies[j]!;
          if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 9) count += 1;
        }
      }
      return count;
    };
    const before = overlaps();
    for (let tick = 0; tick < 60; tick += 1) {
      grid(1);
      for (const body of bodies) {
        body.x += body.vx;
        body.y += body.vy;
        body.z += body.vz;
        body.vx *= 0.6;
        body.vy *= 0.6;
        body.vz *= 0.6;
      }
    }
    expect(overlaps()).toBeLessThan(before * 0.05);
  });

  it("ignores bodies without a finite position", () => {
    const bodies: Body[] = [
      { index: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, r: 5 },
      { index: 1, x: Number.NaN, y: 0, z: 0, vx: 0, vy: 0, vz: 0, r: 5 },
      { index: 2, x: 1, y: 0, z: 0, vx: 0, vy: 0, vz: 0, r: 5 },
    ];
    const grid = createGridCollideForce<Body>(5);
    grid.initialize(bodies, random, 3);
    grid(1);
    expect(bodies[1]!.vx).toBe(0);
    expect(bodies[0]!.vx).toBeLessThan(0);
    expect(bodies[2]!.vx).toBeGreaterThan(0);
  });

  it("re-reads radii when the radius accessor changes", () => {
    const bodies: Body[] = [
      { index: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, r: 5 },
      { index: 1, x: 12, y: 0, z: 0, vx: 0, vy: 0, vz: 0, r: 5 },
    ];
    const grid = createGridCollideForce<Body>(5);
    grid.initialize(bodies, random, 3);
    grid(1);
    expect(bodies[0]!.vx).toBe(0);
    grid.radius(10);
    grid(1);
    expect(bodies[0]!.vx).toBeLessThan(0);
  });
});
