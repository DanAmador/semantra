import { describe, expect, it } from "vitest";

import {
  arrowChipText,
  arrowGeometry,
  boxesOverlap,
  datasetNameBox,
  kindNameSides,
  lensMap,
  mapLabelBoxes,
  placeTerritoryNames,
  type ArrowGeometry,
  type LabelBox,
} from "./lensGeometry";
import { lensArrowId, lensKindKey, lensLayout, TERRITORY_PAD, type LensArrow, type LensKind, type LensLayout } from "./lensModel";

const LENS = { width: 1000, height: 700 };

const kind = (sourceId: string, key: string, x: number, y: number, r: number, count = 3): LensKind => ({
  sourceId,
  key,
  name: key,
  count,
  x,
  y,
  r,
});

/** A hand-placed layout: the engine's Part below Wikidata's "human", whose name sits right where the engine's name would go. */
const crowded = (): LensLayout => ({
  datasets: [
    { sourceId: "engine", name: "1-CylinderEngine 6", tone: "#6b8f5e", kinds: [kind("engine", "Part", 400, 300, 30, 59)] },
    {
      sourceId: "wd",
      name: "Wikidata",
      tone: "#5d7fa6",
      kinds: [kind("wd", "human", 400, 192, 16, 1), kind("wd", "occupation", 560, 192, 16, 1)],
    },
  ],
  arrows: [
    {
      id: lensArrowId("occupation", { sourceId: "wd", key: "human" }, { sourceId: "wd", key: "occupation" }),
      relation: "occupation",
      from: { sourceId: "wd", key: "human" },
      to: { sourceId: "wd", key: "occupation" },
      count: 1,
      meaning: "unknown",
    },
  ],
  scale: 1,
  frame: { x: 16, y: 16, width: 968, height: 668 },
});

const expectClear = (layout: LensLayout, geometry: readonly ArrowGeometry[], names: Map<string, { x: number; y: number }>) => {
  const obstacles = mapLabelBoxes(layout, geometry);
  const boxes = layout.datasets.map((dataset) => datasetNameBox(dataset.name, names.get(dataset.sourceId)!));
  for (const box of boxes) {
    for (const obstacle of obstacles) expect(boxesOverlap(box, obstacle)).toBe(false);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(LENS.width);
    expect(box.top).toBeGreaterThanOrEqual(0);
  }
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) expect(boxesOverlap(boxes[i]!, boxes[j]!)).toBe(false);
  }
};

describe("placeTerritoryNames (#159)", () => {
  it("puts a Dataset's name just above its territory when nothing is in the way", () => {
    const layout = crowded();
    const alone: LensLayout = { ...layout, datasets: [layout.datasets[0]!], arrows: [] };
    const names = placeTerritoryNames(alone, [], LENS);
    // Centred over its kinds, above the territory's top edge.
    expect(names.get("engine")).toEqual({ x: 400, y: 300 - 30 - TERRITORY_PAD - 8 });
  });

  it("nudges a name off another Dataset's kind names, chips and name", () => {
    const layout = crowded();
    const geometry = arrowGeometry(layout);
    const names = placeTerritoryNames(layout, geometry, LENS);
    // Straight above would sit on "human" (its circle and its name below it).
    const straightAbove = datasetNameBox("1-CylinderEngine 6", { x: 400, y: 300 - 30 - TERRITORY_PAD - 8 });
    expect(mapLabelBoxes(layout, geometry).some((box) => boxesOverlap(straightAbove, box))).toBe(true);
    expect(names.get("engine")).not.toEqual({ x: 400, y: 300 - 30 - TERRITORY_PAD - 8 });
    expectClear(layout, geometry, names);
    expect(placeTerritoryNames(layout, geometry, LENS)).toEqual(names);
  });

  it("keeps two Datasets' names apart on a laid-out map", () => {
    const node = (id: string, sourceId: string, key: string) => ({ id, sourceId, kind: key });
    const layout = lensLayout({
      nodes: [node("p1", "engine", "Part"), node("p2", "engine", "Part"), node("h1", "wd", "human")],
      links: [{ source: "p1", target: "p2", relation: "interference" }],
      datasets: [
        { sourceId: "engine", name: "1-CylinderEngine 6", tone: "#6b8f5e", meanings: {} },
        { sourceId: "wd", name: "Wikidata", tone: "#5d7fa6", meanings: {} },
      ],
      // Both Datasets' nodes on one spot, as an engine and a Wikidata entity were in the live check.
      screen: new Map([
        ["p1", { x: 500, y: 350 }],
        ["p2", { x: 500, y: 350 }],
        ["h1", { x: 500, y: 350 }],
      ]),
      ...LENS,
    });
    const geometry = arrowGeometry(layout);
    expectClear(layout, geometry, placeTerritoryNames(layout, geometry, LENS));
  });
});

/** A hand-placed layout of kinds in one Dataset, with the given arrows between them. */
const handLayout = (kinds: LensKind[], arrows: LensArrow[]): LensLayout => ({
  datasets: [{ sourceId: "e", name: "Engine", tone: "#6b8f5e", kinds }],
  arrows,
  scale: 1,
  frame: { x: 16, y: 16, width: 968, height: 668 },
});

const relation = (name: string, from: string, to: string, count = 1): LensArrow => ({
  id: lensArrowId(name, { sourceId: "e", key: from }, { sourceId: "e", key: to }),
  relation: name,
  from: { sourceId: "e", key: from },
  to: { sourceId: "e", key: to },
  count,
  meaning: "unknown",
});

describe("arrowGeometry (#159)", () => {
  it("bends a pair's arrows around a kind in their way", () => {
    const layout = handLayout(
      [kind("e", "A", 200, 300, 20), kind("e", "B", 500, 300, 30), kind("e", "C", 800, 300, 20)],
      [relation("links", "A", "C")],
    );
    const [entry] = arrowGeometry(layout);
    // The curve's middle clears B's circle.
    const middle = entry!.spots[0]!;
    expect(Math.abs(middle.y - 300)).toBeGreaterThan(30);
    // With nothing in the way, it runs straight.
    const clear = handLayout([kind("e", "A", 200, 300, 20), kind("e", "C", 800, 300, 20)], [relation("links", "A", "C")]);
    expect(arrowGeometry(clear)[0]!.spots[0]!.y).toBeCloseTo(300);
  });

  it("puts a kind's name over its circle when an arrow comes in from straight below", () => {
    const layout = handLayout(
      [kind("e", "Top", 400, 150, 20), kind("e", "Bottom", 400, 500, 20), kind("e", "Side", 800, 500, 20)],
      [relation("links", "Top", "Bottom"), relation("links", "Bottom", "Side")],
    );
    const sides = kindNameSides(layout);
    expect(sides.get(lensKindKey({ sourceId: "e", key: "Top" }))).toBe("above");
    // An arrow from straight above wins: the name stays under.
    expect(sides.get(lensKindKey({ sourceId: "e", key: "Bottom" }))).toBe("below");
    expect(sides.get(lensKindKey({ sourceId: "e", key: "Side" }))).toBe("below");
  });
});

describe("lensMap (#159)", () => {
  const ENGINE = { sourceId: "engine", name: "Engine", tone: "#6b8f5e", meanings: {} };
  const WIKIDATA = { sourceId: "wd", name: "Wikidata", tone: "#5d7fa6", meanings: {} };
  const input = {
    nodes: [
      { id: "g1", sourceId: "engine", kind: "Part group" },
      { id: "p1", sourceId: "engine", kind: "Part" },
      { id: "p2", sourceId: "engine", kind: "Part" },
      { id: "w1", sourceId: "wd", kind: "material" },
    ],
    links: [
      { source: "g1", target: "p1", relation: "contains" },
      { source: "p1", target: "p2", relation: "interference" },
    ],
    datasets: [ENGINE, WIKIDATA],
    width: 1000,
    height: 600,
  };

  /** Every chip shown, as the map draws it. */
  const chipBoxes = (map: ReturnType<typeof lensMap>): LabelBox[] => {
    const kindBoxes = map.layout.datasets.flatMap((dataset) => dataset.kinds).length * 2;
    return mapLabelBoxes(map.layout, map.geometry, map.sides).slice(kindBoxes);
  };

  /** Everything the map holds lies inside its `width` by `height`. */
  const expectInside = (map: ReturnType<typeof lensMap>) => {
    const pad = TERRITORY_PAD * map.layout.scale;
    for (const dataset of map.layout.datasets) {
      for (const entry of dataset.kinds) {
        expect(entry.x - entry.r - pad).toBeGreaterThanOrEqual(0);
        expect(entry.y - entry.r - pad).toBeGreaterThanOrEqual(0);
        expect(entry.x + entry.r + pad).toBeLessThanOrEqual(map.width);
        expect(entry.y + entry.r + pad).toBeLessThanOrEqual(map.height);
      }
      const name = datasetNameBox(dataset.name, map.names.get(dataset.sourceId)!);
      expect(name.top).toBeGreaterThanOrEqual(0);
      expect(name.right).toBeLessThanOrEqual(map.width);
    }
    for (const box of mapLabelBoxes(map.layout, map.geometry, map.sides)) {
      expect(box.left).toBeGreaterThanOrEqual(0);
      expect(box.right).toBeLessThanOrEqual(map.width);
      expect(box.bottom).toBeLessThanOrEqual(map.height);
    }
  };

  it("lays the map out across all the room it is given, everything inside", () => {
    const map = lensMap(input);
    expect([map.width, map.height]).toEqual([1000, 600]);
    expect(map.geometry).toHaveLength(2);
    const xs = map.layout.datasets.flatMap((dataset) => dataset.kinds.map((entry) => entry.x));
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(500);
    expectInside(map);
  });

  it("places every chip clear of the kinds, their names and each other when there is room", () => {
    const nodes = ["A", "B", "C", "D"].flatMap((key) => [0, 1].map((index) => ({ id: `${key}${index}`, sourceId: "engine", kind: key })));
    const links = ["touches", "fastens", "clearance", "interference"].flatMap((name) => [
      { source: "A0", target: "B0", relation: name },
      { source: "A1", target: "C0", relation: name },
      { source: "B1", target: "D0", relation: name },
    ]);
    const map = lensMap({ ...input, nodes, links, datasets: [ENGINE] });
    expect(map.geometry.every((entry) => !entry.tucked)).toBe(true);
    const chips = chipBoxes(map);
    expect(chips).toHaveLength(12);
    const kinds = mapLabelBoxes(map.layout, [], map.sides);
    for (let i = 0; i < chips.length; i += 1) {
      for (const box of kinds) expect(boxesOverlap(chips[i]!, box)).toBe(false);
      for (let j = i + 1; j < chips.length; j += 1) expect(boxesOverlap(chips[i]!, chips[j]!)).toBe(false);
    }
    expectInside(map);
  });

  it("tucks away the chips a crowded map has no clear spot for, the busiest arrows' chips first to be shown", () => {
    const keys = ["A", "B", "C", "D", "E", "F"];
    const nodes = keys.map((key) => ({ id: key, sourceId: "engine", kind: key }));
    const names = ["touches", "fastens", "clearance", "interference", "contains"];
    const links = keys.flatMap((a, i) =>
      keys.slice(i + 1).flatMap((b) => names.map((name, n) => ({ source: a, target: b, relation: `${name}_${n}` }))),
    );
    // The chips' own counts, most links first: the first arrow always has a spot.
    links.push({ source: "A", target: "B", relation: "touches_0" }, { source: "A", target: "B", relation: "touches_0" });
    const map = lensMap({ ...input, nodes, links, datasets: [ENGINE], width: 420, height: 320 });
    const tucked = map.geometry.filter((entry) => entry.tucked);
    expect(tucked.length).toBeGreaterThan(0);
    expect(map.geometry[0]!.tucked).toBeUndefined();
    expect(arrowChipText(map.geometry[0]!.arrow, map.layout)).toBe("touches_0 3");
    // The chips shown cover no other shown chip.
    const chips = chipBoxes(map);
    for (let i = 0; i < chips.length; i += 1) {
      for (let j = i + 1; j < chips.length; j += 1) expect(boxesOverlap(chips[i]!, chips[j]!)).toBe(false);
    }
  });

  it("keeps the arrangement on screen, and is the same map for the same Scene", () => {
    const screen = new Map([
      ["g1", { x: 100, y: 100 }],
      ["p1", { x: 300, y: 120 }],
      ["p2", { x: 300, y: 140 }],
      ["w1", { x: 800, y: 600 }],
    ]);
    const map = lensMap({ ...input, screen });
    const at = (sourceId: string, key: string) =>
      map.layout.datasets.find((dataset) => dataset.sourceId === sourceId)!.kinds.find((entry) => entry.key === key)!;
    // Wikidata's material is below and right of the engine's kinds, as its node is on screen.
    expect(at("wd", "material").x).toBeGreaterThan(at("engine", "Part").x);
    expect(at("wd", "material").y).toBeGreaterThan(at("engine", "Part").y);
    expect(at("engine", "Part").x).toBeGreaterThan(at("engine", "Part group").x);
    expectInside(map);
    expect(lensMap({ ...input, screen })).toEqual(map);
  });
});
