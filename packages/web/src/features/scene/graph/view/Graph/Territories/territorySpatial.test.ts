import { describe, expect, it } from "vitest";

import { assignTerritoryHues, unionAdjacency } from "./territoryColors";
import { buildSpatialAdjacency } from "./territorySpatial";

interface Seed {
  at: readonly [number, number, number];
  group: number;
  opacity?: number;
}

const input = (seeds: readonly Seed[], groupCount: number, radius: number) => {
  const positions = new Float32Array(Math.max(1, seeds.length) * 4);
  const slotGroups = new Float32Array(Math.max(1, seeds.length)).fill(-1);
  seeds.forEach(({ at, group, opacity = 1 }, i) => {
    positions.set([at[0], at[1], at[2], opacity], i * 4);
    slotGroups[i] = group;
  });
  return { positions, slotGroups, slotCount: seeds.length, groupCount, radius };
};

const rng = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

describe("buildSpatialAdjacency: groups whose territories touch in space", () => {
  it("links two groups with no edge between them when their nodes sit within twice the reach", () => {
    // Reach 10: territories of nodes 19 apart overlap.
    const adjacency = buildSpatialAdjacency(
      input([{ at: [0, 0, 0], group: 0 }, { at: [19, 0, 0], group: 1 }], 2, 10),
    );
    expect(adjacency).toEqual([[1], [0]]);
  });

  it("two unlinked groups that sit close get different hues", () => {
    const seeds: Seed[] = [
      { at: [0, 0, 0], group: 0 },
      { at: [5, 0, 0], group: 0 },
      { at: [22, 0, 0], group: 1 },
      { at: [27, 0, 0], group: 1 },
    ];
    const noEdges: number[][] = [[], []];
    const adjacency = unionAdjacency(noEdges, buildSpatialAdjacency(input(seeds, 2, 10)));
    const [a, b] = assignTerritoryHues(adjacency);
    expect(a).not.toBe(b);
  });

  it("does not link groups farther apart than twice the reach, and measures in 3D", () => {
    expect(
      buildSpatialAdjacency(input([{ at: [0, 0, 0], group: 0 }, { at: [21, 0, 0], group: 1 }], 2, 10)),
    ).toEqual([[], []]);
    expect(
      buildSpatialAdjacency(input([{ at: [0, 0, 0], group: 0 }, { at: [0, 0, 25], group: 1 }], 2, 10)),
    ).toEqual([[], []]);
  });

  it("ignores hidden nodes, nodes with no territory, and pairs within one group", () => {
    const adjacency = buildSpatialAdjacency(
      input(
        [
          { at: [0, 0, 0], group: 0 },
          { at: [1, 0, 0], group: 0 },
          { at: [2, 0, 0], group: 1, opacity: 0 },
          { at: [3, 0, 0], group: -1 },
        ],
        2,
        10,
      ),
    );
    expect(adjacency).toEqual([[], []]);
  });

  it("matches a brute-force check on sparse random scenes (the grid misses no pair)", () => {
    const random = rng(115);
    for (let trial = 0; trial < 20; trial += 1) {
      const groupCount = 2 + Math.floor(random() * 12);
      const radius = 2 + random() * 8;
      // Sparse enough that no group has two nodes in one eighth of a cell, so no sample is dropped.
      const seeds: Seed[] = Array.from({ length: 20 + Math.floor(random() * 40) }, () => ({
        at: [random() * 200 - 100, random() * 200 - 100, random() * 40 - 20] as const,
        group: Math.floor(random() * groupCount),
      }));
      const expected = Array.from({ length: groupCount }, () => new Set<number>());
      for (const a of seeds) {
        for (const b of seeds) {
          if (a.group === b.group) continue;
          const d = Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1], a.at[2] - b.at[2]);
          if (d <= 2 * radius) expected[a.group]!.add(b.group);
        }
      }
      expect(buildSpatialAdjacency(input(seeds, groupCount, radius))).toEqual(
        expected.map((set) => [...set].sort((x, y) => x - y)),
      );
    }
  });

  it("keeps dense cells bounded: a few samples per group per cell, not every node pair", () => {
    // 2,000 nodes of each of two groups, piled up 3 reaches apart (no contact).
    const seeds: Seed[] = [];
    for (let i = 0; i < 2000; i += 1) seeds.push({ at: [i * 1e-4, 0, 0], group: 0 });
    for (let i = 0; i < 2000; i += 1) seeds.push({ at: [30 + i * 1e-4, 0, 0], group: 1 });
    const stats = { distanceChecks: 0 };
    expect(buildSpatialAdjacency(input(seeds, 2, 10), stats)).toEqual([[], []]);
    // Every node pair would be 4,000,000 checks.
    expect(stats.distanceChecks).toBeGreaterThan(0);
    expect(stats.distanceChecks).toBeLessThan(1000);

    // Moved into contact, they link, still cheaply.
    const touching = seeds.map((seed) => (seed.group === 1 ? { ...seed, at: [15 + seed.at[0] - 30, 0, 0] as const } : seed));
    const touchStats = { distanceChecks: 0 };
    expect(buildSpatialAdjacency(input(touching, 2, 10), touchStats)).toEqual([[1], [0]]);
    expect(touchStats.distanceChecks).toBeLessThan(1000);
  });

  it("never links two groups that are not really in contact (samples are real nodes)", () => {
    const random = rng(2027);
    for (let trial = 0; trial < 10; trial += 1) {
      const groupCount = 3 + Math.floor(random() * 20);
      const radius = 5 + random() * 20;
      const seeds: Seed[] = Array.from({ length: 1500 }, () => ({
        at: [random() * 300, random() * 300, random() * 60] as const,
        group: Math.floor(random() * groupCount),
      }));
      const truth = Array.from({ length: groupCount }, () => new Set<number>());
      for (const a of seeds) {
        for (const b of seeds) {
          if (a.group === b.group) continue;
          if (Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1], a.at[2] - b.at[2]) <= 2 * radius) {
            truth[a.group]!.add(b.group);
          }
        }
      }
      const found = buildSpatialAdjacency(input(seeds, groupCount, radius));
      let pairs = 0;
      let hits = 0;
      found.forEach((neighbours, g) => {
        for (const other of neighbours) expect(truth[g]!.has(other)).toBe(true);
      });
      truth.forEach((set, g) => {
        pairs += set.size;
        for (const other of set) if (found[g]!.includes(other)) hits += 1;
      });
      // Dense scenes: sampling may miss a rare barely-touching pair, never most of them.
      expect(hits / Math.max(1, pairs)).toBeGreaterThan(0.95);
    }
  });
});
