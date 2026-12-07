import { describe, expect, it } from "vitest";

import {
  TERRITORY_NAME_BUDGET,
  TERRITORY_NAME_BUDGET_COMPACT,
  placeTerritoryNames,
  territoryNameBox,
  type PlacedTerritoryName,
  type TerritoryNameCandidate,
} from "./territoryNames";

const VIEW = { width: 1200, height: 800 };

const rng = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const region = (key: string, x: number, y: number, radius: number, count = 10): TerritoryNameCandidate => ({
  key,
  text: key,
  tier: "region",
  count,
  x,
  y,
  radius,
});

const overlaps = (placed: readonly PlacedTerritoryName[], candidates: readonly TerritoryNameCandidate[]) => {
  const textOf = new Map(candidates.map((candidate) => [candidate.key, candidate.text]));
  const boxes = placed.map((name) => territoryNameBox(name, textOf.get(name.key)!));
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      if (a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0) return true;
    }
  }
  return false;
};

/**
 * A nested Grouping: family 0 at the centre of the screen, 5 more around it, each with 8 inner
 * regions around its own centre. `zoom` scales the picture about the screen centre, as a dolly
 * toward family 0 would.
 */
const INNER_OFFSETS = [
  [-45, -25],
  [45, -25],
  [-45, 25],
  [45, 25],
  [0, -50],
  [0, 50],
  [-80, 0],
  [80, 0],
] as const;
const nestedScene = (zoom: number): TerritoryNameCandidate[] => {
  const cx = VIEW.width / 2;
  const cy = VIEW.height / 2;
  const candidates: TerritoryNameCandidate[] = [];
  for (let f = 0; f < 6; f += 1) {
    const angle = ((f - 1) / 5) * Math.PI * 2;
    const fx = f === 0 ? cx : cx + Math.cos(angle) * 250 * zoom;
    const fy = f === 0 ? cy : cy + Math.sin(angle) * 250 * zoom;
    const familyRadius = 70 * zoom;
    candidates.push({ key: `f${f}`, text: `family ${f}`, tier: "family", count: 40, x: fx, y: fy, radius: familyRadius });
    INNER_OFFSETS.forEach(([dx, dy], r) => {
      candidates.push({
        key: `f${f}r${r}`,
        text: `region ${f}.${r}`,
        tier: "inner",
        count: 8,
        x: fx + dx * zoom,
        y: fy + dy * zoom,
        radius: 18 * zoom,
        parentRadius: familyRadius,
      });
    });
  }
  return candidates;
};

describe("placeTerritoryNames", () => {
  it("is deterministic, whatever order the candidates come in", () => {
    const random = rng(3);
    const candidates = Array.from({ length: 60 }, (_unused, i) =>
      region(`g${i}`, random() * VIEW.width, random() * VIEW.height, 10 + random() * 80, 3 + Math.floor(random() * 30)),
    );
    const first = placeTerritoryNames(candidates, VIEW);
    const shuffled = [...candidates].sort(() => random() - 0.5);
    expect(placeTerritoryNames(shuffled, VIEW)).toEqual(first);
    expect(placeTerritoryNames(candidates, VIEW)).toEqual(first);
  });

  it("never overlaps two names", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const random = rng(seed);
      const candidates = Array.from({ length: 80 }, (_unused, i) =>
        region(`g${i}`, random() * VIEW.width, random() * VIEW.height, 10 + random() * 120),
      );
      const placed = placeTerritoryNames(candidates, VIEW);
      expect(placed.length).toBeGreaterThan(5);
      expect(overlaps(placed, candidates)).toBe(false);
    }
  });

  it("places each name at its Group's screen centroid", () => {
    const [placed] = placeTerritoryNames([region("a", 300, 200, 60)], VIEW);
    expect(placed).toMatchObject({ key: "a", x: 300, y: 200 });
  });

  it("at fit, names only the families of a nested Grouping; zooming in brings in the inner names", () => {
    const atFit = placeTerritoryNames(nestedScene(1), VIEW);
    expect(atFit.map((name) => name.tier)).toEqual(Array(6).fill("family"));

    const closer = placeTerritoryNames(nestedScene(3.5), VIEW);
    const inner = closer.filter((name) => name.tier === "inner");
    expect(inner.length).toBeGreaterThan(0);
    expect(inner.filter((name) => name.key.startsWith("f0r")).length).toBeGreaterThan(3);
    expect(closer.length).toBeGreaterThan(atFit.length);
    expect(overlaps(closer, nestedScene(3.5))).toBe(false);
  });

  it("names the largest Groups first when a flat Grouping has more than fit", () => {
    const candidates = Array.from({ length: 40 }, (_unused, i) =>
      region(`g${i}`, 60 + (i % 8) * 140, 80 + Math.floor(i / 8) * 150, 20 + i * 2),
    );
    const placed = placeTerritoryNames(candidates, VIEW);
    expect(placed.length).toBeLessThanOrEqual(TERRITORY_NAME_BUDGET);
    const shown = new Set(placed.map((name) => name.key));
    // The biggest one is always named; the smallest is the first to go.
    expect(shown.has("g39")).toBe(true);
    expect(shown.has("g0")).toBe(false);
  });

  it("makes a Group under 3 nodes wait for a lot more screen before it gets a name", () => {
    expect(placeTerritoryNames([region("tiny", 400, 300, 30, 2)], VIEW)).toEqual([]);
    expect(placeTerritoryNames([region("big", 400, 300, 30, 12)], VIEW)).toHaveLength(1);
    expect(placeTerritoryNames([region("tiny", 400, 300, 60, 2)], VIEW)).toHaveLength(1);
  });

  it("keeps a name it already shows a little past the point where a new one would appear (no flicker)", () => {
    const candidate = region("edge", 400, 300, 14.5);
    expect(placeTerritoryNames([candidate], VIEW)).toEqual([]);
    expect(placeTerritoryNames([candidate], { ...VIEW, previous: new Set(["edge"]) })).toHaveLength(1);
  });

  it("prefers a name already shown when two would collide", () => {
    const a = region("a", 400, 300, 40);
    const b = region("b", 410, 302, 41);
    expect(placeTerritoryNames([a, b], VIEW).map((name) => name.key)).toEqual(["b"]);
    expect(placeTerritoryNames([a, b], { ...VIEW, previous: new Set(["a"]) }).map((name) => name.key)).toEqual(["a"]);
  });

  it("always names a hovered Group, first", () => {
    const small = { ...region("hot", 400, 300, 4, 2), hot: true };
    const big = region("big", 405, 300, 90);
    expect(placeTerritoryNames([small, big], VIEW).map((name) => name.key)).toEqual(["hot"]);
  });

  it("keeps inner names off the map at fit, even for a family spread over the whole scene", () => {
    // A family whose members sit all over an unarranged layout is as big as the scene on screen.
    const spread = nestedScene(1.5).map((candidate) =>
      candidate.tier === "inner" ? { ...candidate, parentRadius: 400 } : candidate,
    );
    expect(placeTerritoryNames(spread, { ...VIEW, sceneRadius: 300 }).some((name) => name.tier === "inner")).toBe(false);
    expect(placeTerritoryNames(spread, { ...VIEW, sceneRadius: 700 }).some((name) => name.tier === "inner")).toBe(true);
  });

  it("names a Group that gathers the small ones last, and only with a lot of screen", () => {
    const other = { ...region("other", 400, 300, 30, 12), other: true };
    expect(placeTerritoryNames([other], VIEW)).toEqual([]);
    expect(placeTerritoryNames([{ ...other, radius: 60 }], VIEW)).toHaveLength(1);
    const real = region("real", 410, 300, 30, 12);
    expect(placeTerritoryNames([{ ...other, radius: 60 }, real], VIEW).map((name) => name.key)).toEqual(["real"]);
  });

  it("drops names whose centroid is off screen", () => {
    expect(placeTerritoryNames([region("off", -200, 300, 90)], VIEW)).toEqual([]);
  });

  it("shows fewer names on a phone-sized screen", () => {
    const candidates = Array.from({ length: 60 }, (_unused, i) =>
      region(`g${i}`, 20 + (i % 6) * 60, 30 + Math.floor(i / 6) * 70, 30, 12),
    );
    const placed = placeTerritoryNames(candidates, { width: 390, height: 800 });
    expect(placed.length).toBeLessThanOrEqual(TERRITORY_NAME_BUDGET_COMPACT);
  });

  it("sizes names by Group size and level, and fades a family name you are inside of", () => {
    const [small] = placeTerritoryNames([region("s", 300, 300, 20)], VIEW);
    const [large] = placeTerritoryNames([region("l", 300, 300, 150)], VIEW);
    expect(large!.fontSize).toBeGreaterThan(small!.fontSize);

    const family: TerritoryNameCandidate = { key: "f", text: "f", tier: "family", count: 50, x: 300, y: 300, radius: 150 };
    const inner: TerritoryNameCandidate = { ...family, key: "i", tier: "inner", x: 700, radius: 150, parentRadius: 600 };
    const [familyName, innerName] = placeTerritoryNames([family, inner], VIEW);
    expect(familyName!.fontSize).toBeGreaterThan(innerName!.fontSize);
    expect(familyName!.opacity).toBe(1);
    const [inside] = placeTerritoryNames([{ ...family, radius: 600 }], VIEW);
    expect(inside!.opacity).toBeLessThan(1);
  });
});
