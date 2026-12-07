import { describe, expect, it } from "vitest";

import {
  TERRITORY_PALETTE,
  TERRITORY_PALETTES,
  TERRITORY_THEME_COLOR_GLSL,
  assignTerritoryHues,
  territoryColorHex,
  territoryShadeHex,
  territoryThemeHex,
  unionAdjacency,
} from "./territoryColors";
import { TERRITORY_THEME_LOOKS } from "./territoryLook";
import { buildSpatialAdjacency } from "./territorySpatial";

import { oklch } from "@/features/scene/canvas/oklab";

/** mulberry32: a seeded PRNG, so the property test is reproducible. */
const rng = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/**
 * A planar-ish adjacency: random points in a square, each linked to its few
 * nearest neighbours (the way map regions touch their neighbours).
 */
const planarishAdjacency = (count: number, random: () => number): number[][] => {
  const points = Array.from({ length: count }, () => [random(), random()] as const);
  const sets = points.map(() => new Set<number>());
  points.forEach(([x, y], i) => {
    const nearest = points
      .map(([px, py], j) => ({ j, d: (px - x) ** 2 + (py - y) ** 2 }))
      .filter(({ j }) => j !== i)
      .sort((a, b) => a.d - b.d)
      .slice(0, 1 + Math.floor(random() * 4));
    for (const { j } of nearest) {
      sets[i]!.add(j);
      sets[j]!.add(i);
    }
  });
  return sets.map((set) => [...set].sort((a, b) => a - b));
};

const hsl = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  let h = 0;
  if (d) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  return { h, s: d ? d / (1 - Math.abs(2 * l - 1)) : 0, l };
};

describe("assignTerritoryHues", () => {
  it("never gives two adjacent groups the same hue (random planar-ish maps)", () => {
    const random = rng(20260927);
    for (let trial = 0; trial < 60; trial += 1) {
      const count = 2 + Math.floor(random() * 180);
      const adjacency = planarishAdjacency(count, random);
      const hues = assignTerritoryHues(adjacency);
      expect(hues).toHaveLength(count);
      adjacency.forEach((neighbours, i) => {
        for (const j of neighbours) expect(hues[i]).not.toBe(hues[j]);
      });
      // A planar-ish map never runs out of the base palette.
      expect(Math.max(...hues)).toBeLessThan(TERRITORY_PALETTE.length);
    }
  });

  it("is deterministic for the same input", () => {
    const adjacency = planarishAdjacency(120, rng(7));
    expect(assignTerritoryHues(adjacency)).toEqual(assignTerritoryHues(adjacency));
  });

  it("spreads hues across the palette instead of reusing the first few", () => {
    const isolated = Array.from({ length: TERRITORY_PALETTE.length }, () => [] as number[]);
    expect(new Set(assignTerritoryHues(isolated)).size).toBe(TERRITORY_PALETTE.length);
  });

  it("still separates every neighbour when a group touches more groups than the palette has hues", () => {
    const size = TERRITORY_PALETTE.length + 3;
    const all = Array.from({ length: size }, (_unused, j) => j);
    const complete = all.map((i) => all.filter((j) => j !== i));
    const hues = assignTerritoryHues(complete);
    expect(new Set(hues).size).toBe(size);
    expect(new Set(hues.map(territoryColorHex)).size).toBe(size);
  });

  it("ignores self links and out-of-range neighbours", () => {
    expect(assignTerritoryHues([[0, 1, 9], [0, 1]])).toHaveLength(2);
    const [a, b] = assignTerritoryHues([[0, 1, 9], [0, 1]]);
    expect(a).not.toBe(b);
  });
});

describe("assignTerritoryHues: stable hues", () => {
  const conflictFree = (adjacency: number[][], hues: number[]) =>
    adjacency.every((neighbours, i) => neighbours.every((j) => hues[i] !== hues[j]));

  it("keeps every hue when the neighbours have not changed", () => {
    const adjacency = planarishAdjacency(80, rng(3));
    const first = assignTerritoryHues(adjacency);
    expect(assignTerritoryHues(adjacency, first)).toEqual(first);
  });

  it("changes only one group when a new contact joins two groups of the same hue", () => {
    const adjacency = planarishAdjacency(60, rng(11));
    const first = assignTerritoryHues(adjacency);
    const i = 0;
    const j = first.findIndex((hue, k) => k !== i && hue === first[i] && !adjacency[i]!.includes(k));
    expect(j).toBeGreaterThan(0);
    const touched = adjacency.map((neighbours) => [...neighbours]);
    touched[i]!.push(j);
    touched[j]!.push(i);
    const second = assignTerritoryHues(touched, first);
    expect(conflictFree(touched, second)).toBe(true);
    expect(second.filter((hue, k) => hue !== first[k])).toHaveLength(1);
  });

  it("is stable under a small perturbation of the layout", () => {
    const random = rng(42);
    const groupCount = 30;
    const radius = 4;
    const count = 600;
    const positions = new Float32Array(count * 4);
    const slotGroups = new Float32Array(count);
    for (let slot = 0; slot < count; slot += 1) {
      const group = slot % groupCount;
      // Each group is a blob around its own centre on a 6 x 5 grid, close enough that neighbours touch.
      const cx = (group % 6) * 18;
      const cy = Math.floor(group / 6) * 18;
      positions.set([cx + random() * 16 - 8, cy + random() * 16 - 8, 0, 1], slot * 4);
      slotGroups[slot] = group;
    }
    const adjacencyOf = (data: Float32Array) =>
      buildSpatialAdjacency({ positions: data, slotGroups, slotCount: count, groupCount, radius });
    const before = adjacencyOf(positions);
    // The blobs really do touch, so the layout constrains the hues.
    expect(before.filter((neighbours) => neighbours.length > 0).length).toBeGreaterThan(20);
    const first = assignTerritoryHues(before);

    const nudged = positions.slice();
    for (let slot = 0; slot < count; slot += 1) {
      nudged[slot * 4] += random() * 0.4 - 0.2;
      nudged[slot * 4 + 1] += random() * 0.4 - 0.2;
    }
    const nudgedAdjacency = adjacencyOf(nudged);
    const second = assignTerritoryHues(nudgedAdjacency, first);
    expect(conflictFree(nudgedAdjacency, second)).toBe(true);
    const changed = second.filter((hue, k) => hue !== first[k]).length;
    expect(changed).toBeLessThanOrEqual(2);
  });

  it("ignores a stale previous hue that now clashes, and never leaves a conflict", () => {
    const adjacency = [[1], [0]];
    const hues = assignTerritoryHues(adjacency, [3, 3]);
    expect(hues[0]).toBe(3);
    expect(hues[1]).not.toBe(3);
  });
});

describe("unionAdjacency", () => {
  it("merges two neighbour lists, sorted and without duplicates", () => {
    expect(unionAdjacency([[1], [0], []], [[2], [], [0]])).toEqual([[1, 2], [0], [0]]);
  });
});

describe("the territory palette", () => {
  it("is calm paper and ink: muted, with no ember orange and no teal", () => {
    for (const hex of TERRITORY_PALETTE) {
      const { h, s } = hsl(hex);
      expect(s).toBeLessThanOrEqual(0.45);
      if (s > 0.12) {
        expect(h >= 15 && h <= 42, `${hex} reads orange`).toBe(false);
        expect(h >= 160 && h <= 200, `${hex} reads teal`).toBe(false);
      }
    }
  });

  it("has well separated hues", () => {
    expect(new Set(TERRITORY_PALETTE).size).toBe(TERRITORY_PALETTE.length);
    expect(TERRITORY_PALETTE.length).toBeGreaterThanOrEqual(7);
  });
});

describe("territoryShadeHex: a nested Grouping's inner regions as tints and shades of their family's hue", () => {
  const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const lightness = (hex: string) => channels(hex).reduce((sum, c) => sum + c, 0);

  it("keeps the family hue for the largest region", () => {
    expect(territoryShadeHex(TERRITORY_PALETTE[0], 0)).toBe(TERRITORY_PALETTE[0]);
  });

  it("alternates lighter tints and darker shades, each step further from the hue", () => {
    const base = TERRITORY_PALETTE[0];
    const [t1, s2, t3, s4] = [1, 2, 3, 4].map((k) => territoryShadeHex(base, k));
    expect(lightness(t1!)).toBeGreaterThan(lightness(base));
    expect(lightness(s2!)).toBeLessThan(lightness(base));
    expect(lightness(t3!)).toBeGreaterThan(lightness(t1!));
    expect(lightness(s4!)).toBeLessThan(lightness(s2!));
  });

  it("gives every rank of one family a different colour, and stays near the hue", () => {
    const base = TERRITORY_PALETTE[3];
    const shades = Array.from({ length: 8 }, (_unused, k) => territoryShadeHex(base, k));
    expect(new Set(shades).size).toBe(shades.length);
    for (const shade of shades) expect(Math.abs(hsl(shade).h - hsl(base).h)).toBeLessThan(20);
  });
});

describe("the territory palette per theme (#131)", () => {
  it("light is the paper palette, unchanged, and the shift is off", () => {
    expect(TERRITORY_PALETTES.light).toBe(TERRITORY_PALETTE);
    expect([...TERRITORY_PALETTES.light]).toEqual([
      "#89a7cd",
      "#cdc699",
      "#c9949f",
      "#97b997",
      "#b1a2ce",
      "#bdb6ae",
      "#89916b",
      "#a87d99",
    ]);
    for (const hex of TERRITORY_PALETTE) expect(territoryThemeHex(hex, "light")).toBe(hex);
    expect(TERRITORY_THEME_LOOKS.light.palette).toBeNull();
  });

  it("dark differs for every hue: the same hue, lighter and with more colour", () => {
    expect(TERRITORY_PALETTES.dark).toHaveLength(TERRITORY_PALETTE.length);
    TERRITORY_PALETTE.forEach((hex, index) => {
      const dark = TERRITORY_PALETTES.dark[index]!;
      expect(dark).not.toBe(hex);
      const before = oklch(hex);
      const after = oklch(dark);
      expect(after.lightness).toBeGreaterThan(before.lightness);
      if (before.chroma >= 0.02) {
        expect(after.chroma).toBeGreaterThan(before.chroma);
        const delta = Math.abs(((after.hue - before.hue + 540) % 360) - 180);
        expect(delta).toBeLessThan(10);
      }
      expect(after.chroma).toBeLessThanOrEqual(TERRITORY_THEME_LOOKS.dark.palette!.maxChroma + 0.005);
    });
  });

  it("pins the dark palette, in the paper palette's hue order", () => {
    expect([...TERRITORY_PALETTES.dark]).toEqual([
      "#96cbff",
      "#ebde8d",
      "#ffa9be",
      "#a3e0a4",
      "#d7bbff",
      "#ded1c3",
      "#b3c17b",
      "#e99ccf",
    ]);
  });

  it("keeps a nested family's tints and shades apart and in order on dark", () => {
    for (const hex of TERRITORY_PALETTE) {
      const ranks = [0, 1, 2, 3, 4].map((rank) => territoryShadeHex(hex, rank));
      const dark = ranks.map((shade) => territoryThemeHex(shade, "dark"));
      expect(new Set(dark).size).toBe(dark.length);
      // Lightness order survives the shift: tints stay lighter than shades.
      const lightOrder = [...ranks.keys()].sort((a, b) => oklch(ranks[a]!).lightness - oklch(ranks[b]!).lightness);
      const darkOrder = [...dark.keys()].sort((a, b) => oklch(dark[a]!).lightness - oklch(dark[b]!).lightness);
      expect(darkOrder).toEqual(lightOrder);
    }
  });

  it("the shader applies the same shift, switched by a uniform", () => {
    expect(TERRITORY_THEME_COLOR_GLSL).toContain("vec3 territoryThemeColor(vec3 linearColor)");
    expect(TERRITORY_THEME_COLOR_GLSL).toContain("if (uPaletteShift < 0.5) return linearColor;");
    expect(TERRITORY_THEME_COLOR_GLSL).toContain("lab.x = uPaletteLightnessBase + uPaletteLightnessScale * lab.x;");
  });
});
