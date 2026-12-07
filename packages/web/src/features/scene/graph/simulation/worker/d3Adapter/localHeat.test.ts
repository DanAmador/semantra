import { describe, expect, it } from "vitest";

import {
  LOCAL_HEAT_BY_HOP,
  LOCAL_HEAT_FLOOR,
  applyLocalHeat,
  computeLocalHeat,
  decayLocalHeat,
  peakHeat,
  snapshotVelocities,
  type HeatedNode,
} from "./localHeat";

// A chain 0-1-2-3-4-5 plus a separate pair 6-7.
const CHAIN = [0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 6, 7];

describe("computeLocalHeat", () => {
  it("heats the dragged node and fades out by link distance", () => {
    const heat = computeLocalHeat(8, CHAIN, [0]);
    expect(Array.from(heat)).toEqual([
      ...LOCAL_HEAT_BY_HOP.map((value) => Math.fround(value)),
      0,
      0,
      0,
      0,
    ]);
  });

  it("uses the nearest source when several nodes are dragged", () => {
    const heat = computeLocalHeat(8, CHAIN, [0, 5]);
    expect(heat[4]).toBe(Math.fround(LOCAL_HEAT_BY_HOP[1]));
    expect(heat[2]).toBe(Math.fround(LOCAL_HEAT_BY_HOP[2]));
    expect(heat[6]).toBe(0);
  });

  it("is all zero with no sources", () => {
    expect(Array.from(computeLocalHeat(3, [0, 1], []))).toEqual([0, 0, 0]);
  });
});

describe("applyLocalHeat", () => {
  const RETENTION = 0.6;

  /** A node that, at the tick's alpha, took one step of `v2` from rest. */
  const nodeAfterTick = (v2: number): HeatedNode => ({ x: 10 + v2, y: 0, z: 0, vx: v2, vy: 0, vz: 0 });

  it("gives a node outside the drag the step it would take at the Scene's own alpha", () => {
    // d3 ticked at the drag's 0.35; the Scene's own alpha is 0.05.
    const cool = nodeAfterTick(0.7);
    applyLocalHeat({
      nodes: [cool],
      heat: new Float32Array([0]),
      v0: new Float64Array(3), // at rest before the tick
      alpha: 0.35,
      ambient: 0.05,
      retention: RETENTION,
    });
    // A seventh of the force's step: 0.05 / 0.35.
    expect(cool.vx).toBeCloseTo(0.1, 10);
    expect(cool.x).toBeCloseTo(10.1, 10);
  });

  it("gives a heated node the step it would take at alpha = its heat", () => {
    const warm = nodeAfterTick(0.7);
    applyLocalHeat({
      nodes: [warm],
      heat: new Float32Array([0.2]),
      v0: new Float64Array(3),
      alpha: 0.35,
      ambient: 0,
      retention: RETENTION,
    });
    // heat is stored as float32, hence 5 digits
    expect(warm.vx).toBeCloseTo(0.4, 5);
    expect(warm.x).toBeCloseTo(10.4, 5);
  });

  it("keeps the velocity a node already carried, scaling only this tick's force", () => {
    // Carried 2 units/tick in; no force this tick: d3 just decays it to 1.2.
    const node: HeatedNode = { x: 1.2, y: 0, z: 0, vx: 2 * RETENTION, vy: 0, vz: 0 };
    const v0 = new Float64Array([2, 0, 0]);
    applyLocalHeat({ nodes: [node], heat: null, v0, alpha: 0.35, ambient: 0, retention: RETENTION });
    expect(node.vx).toBeCloseTo(2 * RETENTION, 10);
    expect(node.x).toBeCloseTo(1.2, 10);
  });

  it("never amplifies a step: nodes as hot as the tick, and fixed nodes, are left alone", () => {
    const hottest = nodeAfterTick(0.6);
    const fixed = { ...nodeAfterTick(0.6), fx: 10 };
    const hotScene = nodeAfterTick(0.6);
    applyLocalHeat({
      nodes: [hottest, fixed, hotScene],
      heat: new Float32Array([0.35, 0, 0]),
      v0: new Float64Array(9),
      alpha: 0.35,
      ambient: 0.35,
      retention: RETENTION,
    });
    for (const node of [hottest, fixed, hotScene]) {
      expect(node.vx).toBe(0.6);
      expect(node.x).toBe(10.6);
    }
  });

  it("a held node sheds every force and keeps only its momentum (#109)", () => {
    // Pushed 0.6 by this tick's forces on top of the 2 units/tick it carried in.
    const node: HeatedNode = { x: (2 + 1) * RETENTION, y: 0, z: 0, vx: (2 + 1) * RETENTION, vy: 0, vz: 0 };
    applyLocalHeat({
      nodes: [node],
      heat: new Float32Array([0.35]),
      held: Uint8Array.from([1]),
      v0: new Float64Array([2, 0, 0]),
      alpha: 0.35,
      ambient: 0.35,
      retention: RETENTION,
    });
    expect(node.vx).toBeCloseTo(2 * RETENTION, 10);
    expect(node.x).toBeCloseTo(2 * RETENTION, 10);
  });

  it("a held node sheds forces d3 applies even at alpha 0 (collide)", () => {
    const node = nodeAfterTick(0.6);
    applyLocalHeat({
      nodes: [node],
      heat: null,
      held: Uint8Array.from([1]),
      v0: new Float64Array(3),
      alpha: 0,
      ambient: 0,
      retention: RETENTION,
    });
    expect(node.vx).toBe(0);
    expect(node.x).toBe(10);
  });
});

describe("snapshotVelocities / decayLocalHeat", () => {
  it("snapshots every node's velocity", () => {
    const out = new Float64Array(6);
    snapshotVelocities([{ vx: 1, vy: 2, vz: 3 }, { vx: 4 }], out);
    expect(Array.from(out)).toEqual([1, 2, 3, 4, 0, 0]);
  });

  it("finds the hottest heat", () => {
    expect(peakHeat(new Float32Array([0.1, 0.35, 0.2]))).toBeCloseTo(0.35, 6);
    expect(peakHeat(new Float32Array(3))).toBe(0);
  });

  it("cools released heat each tick and reports when it is gone", () => {
    const heat = new Float32Array([0.35, 0, 0.1]);
    expect(decayLocalHeat(heat, 0.5)).toBe(true);
    expect(heat[0]).toBeCloseTo(0.175, 6);
    expect(heat[1]).toBe(0);

    let ticks = 0;
    while (decayLocalHeat(heat, 0.5)) ticks += 1;
    expect(ticks).toBeGreaterThan(0);
    expect(Array.from(heat).every((value) => value === 0 || value >= LOCAL_HEAT_FLOOR)).toBe(true);
    expect(Array.from(heat)).toEqual([0, 0, 0]);
  });
});
