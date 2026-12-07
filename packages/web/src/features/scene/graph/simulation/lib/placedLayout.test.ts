import { describe, expect, it } from "vitest";

import {
  hasPlaces,
  PLACED_GROUP_PULL,
  PLACED_MIN_SEPARATION,
  placedSideFor,
  placedTargets,
  placeOf,
} from "./placedLayout";

const node = (id: string, position?: unknown) => ({
  id,
  properties: position === undefined ? { name: id } : { position },
});

const distance = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

describe("placeOf", () => {
  it("reads a node's [x, y, z] position", () => {
    expect(placeOf({ position: [1, 2, 3] })).toEqual([1, 2, 3]);
  });

  it("is null for anything else", () => {
    expect(placeOf(null)).toBeNull();
    expect(placeOf({})).toBeNull();
    expect(placeOf({ position: [1, 2] })).toBeNull();
    expect(placeOf({ position: [1, Number.NaN, 3] })).toBeNull();
    expect(placeOf({ position: "1,2,3" })).toBeNull();
  });
});

describe("hasPlaces", () => {
  it("is true when at least half the nodes have a place", () => {
    expect(hasPlaces([node("a", [0, 0, 0]), node("b")])).toBe(true);
    expect(hasPlaces([node("a", [0, 0, 0]), node("b"), node("c")])).toBe(false);
    expect(hasPlaces([])).toBe(false);
  });
});

describe("placedTargets", () => {
  // A stack in metres, Y up, off the origin: gaps of 0.1 m and 0.2 m.
  const stack = [node("base", [1, 0, 5]), node("middle", [1, 0.1, 5]), node("top", [1, 0.3, 5]), node("loose")];

  it("gives a target only to nodes with a place, or a placed neighbour", () => {
    expect([...placedTargets(stack).keys()]).toEqual(["base", "middle", "top"]);
  });

  it("scales alike on every axis so the longest side fits the part count, whatever the units", () => {
    const targets = placedTargets(stack);
    const side = placedSideFor(3);
    // The stack's longest side, 0.3 m, becomes the side three parts get; its proportions stay.
    expect(distance(targets.get("base")!, targets.get("top")!)).toBeCloseTo(side);
    expect(distance(targets.get("middle")!, targets.get("top")!)).toBeCloseTo(
      2 * distance(targets.get("base")!, targets.get("middle")!)
    );
    const inMillimetres = placedTargets(stack.map((entry) => {
      const place = placeOf(entry.properties);
      return place ? node(entry.id, place.map((value) => value * 1000)) : entry;
    }));
    for (const [id, target] of targets) {
      expect(inMillimetres.get(id)!.y, id).toBeCloseTo(target.y);
    }
  });

  it("sizes a model by how many parts it has, never by its finest detail (a big assembly full of fasteners)", () => {
    // 1,000 parts on a 1 m grid, then the same count with half of them packed into a millimetre.
    const grid = Array.from({ length: 1000 }, (_, index) =>
      node(`g${index}`, [index % 10, Math.floor(index / 10) % 10, Math.floor(index / 100)].map((value) => value / 9))
    );
    const packed = grid.map((entry, index) =>
      index % 2 === 0 ? entry : node(entry.id, [0.5 + (index % 7) * 1e-4, 0.5 + (index % 11) * 1e-4, 0.5])
    );
    const sideOf = (targets: Map<string, { x: number; y: number; z: number }>) =>
      Math.max(...["x", "y", "z"].map((axis) => {
        const values = [...targets.values()].map((target) => target[axis as "x"]);
        return Math.max(...values) - Math.min(...values);
      }));

    expect(sideOf(placedTargets(grid))).toBeCloseTo(placedSideFor(1000), 0);
    // The packed half is spread to a node's width, so the side stays within a node or two of it.
    expect(sideOf(placedTargets(packed))).toBeLessThan(placedSideFor(1000) + 4 * PLACED_MIN_SEPARATION);
  });

  it("centres the places on the origin and keeps Y up", () => {
    const targets = placedTargets(stack);
    expect(targets.get("base")!.y).toBeCloseTo(-placedSideFor(3) / 2);
    expect(targets.get("top")!.y).toBeCloseTo(placedSideFor(3) / 2);
    expect(targets.get("base")!.x).toBeCloseTo(0);
  });

  it("spreads nodes that sit on top of each other, once and the same way every time", () => {
    // A bolt in its washer: the same place, next to parts a normal gap away.
    const parts = [
      node("bolt", [0, 0, 0]),
      node("washer", [0, 0, 0]),
      node("block", [0, 0.1, 0]),
      node("pan", [0, -0.1, 0]),
    ];
    const targets = placedTargets(parts);
    expect(distance(targets.get("bolt")!, targets.get("washer")!)).toBeGreaterThanOrEqual(PLACED_MIN_SEPARATION - 1e-6);
    for (const [a, b] of [["bolt", "block"], ["washer", "pan"], ["block", "pan"]] as const) {
      expect(distance(targets.get(a)!, targets.get(b)!), `${a}-${b}`).toBeGreaterThanOrEqual(PLACED_MIN_SEPARATION - 1e-6);
    }
    expect(placedTargets(parts)).toEqual(targets);
  });

  it("puts a node without a place among the placed nodes it touches", () => {
    const parts = [node("left", [0, 0, 0]), node("right", [1, 0, 0]), node("block")];
    const links = [
      { source: "block", target: "left" },
      { source: "right", target: "block" },
    ];
    const targets = placedTargets(parts, { links });
    expect(targets.get("block")!.x).toBeCloseTo((targets.get("left")!.x + targets.get("right")!.x) / 2);
  });

  it("adds a pull toward each node's Group centre when a Grouping arranges", () => {
    const parts = [node("a", [0, 0, 0]), node("b", [1, 0, 0]), node("c", [3, 0, 0]), node("d", [4, 0, 0])];
    const free = placedTargets(parts);
    const pulled = placedTargets(parts, { groupOf: (id) => (id === "a" || id === "b" ? "left" : "right") });
    const leftCentre = (free.get("a")!.x + free.get("b")!.x) / 2;
    expect(pulled.get("a")!.x).toBeCloseTo(free.get("a")!.x + PLACED_GROUP_PULL * (leftCentre - free.get("a")!.x));
    // Groups draw together inside, and keep their places relative to each other.
    expect(pulled.get("b")!.x - pulled.get("a")!.x).toBeLessThan(free.get("b")!.x - free.get("a")!.x);
    expect(pulled.get("c")!.x).toBeGreaterThan(pulled.get("b")!.x);
  });

  it("puts a lone place at the origin", () => {
    expect(placedTargets([node("only", [3, 4, 5])]).get("only")).toEqual({ x: 0, y: 0, z: 0 });
  });
});
