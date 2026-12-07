import type { Vector3Like } from "three";
import { describe, expect, it } from "vitest";

import {
  nodesInScreenRect,
  rectContainsPoint,
  screenRectFromPoints,
  type PixelPoint,
} from "./screenRectSelection";

describe("screenRectFromPoints", () => {
  it("normalizes a forward (down-right) drag", () => {
    expect(screenRectFromPoints({ x: 10, y: 20 }, { x: 100, y: 200 })).toEqual({
      minX: 10,
      minY: 20,
      maxX: 100,
      maxY: 200,
    });
  });

  it("normalizes a backwards / negative-size drag (up-left)", () => {
    expect(screenRectFromPoints({ x: 100, y: 200 }, { x: 10, y: 20 })).toEqual({
      minX: 10,
      minY: 20,
      maxX: 100,
      maxY: 200,
    });
  });

  it("handles a mixed-direction drag (down-left)", () => {
    expect(screenRectFromPoints({ x: 100, y: 20 }, { x: 10, y: 200 })).toEqual({
      minX: 10,
      minY: 20,
      maxX: 100,
      maxY: 200,
    });
  });

  it("produces a zero-size rect for a click (no movement)", () => {
    expect(screenRectFromPoints({ x: 50, y: 50 }, { x: 50, y: 50 })).toEqual({
      minX: 50,
      minY: 50,
      maxX: 50,
      maxY: 50,
    });
  });
});

describe("rectContainsPoint (inclusive edges)", () => {
  const rect = { minX: 0, minY: 0, maxX: 100, maxY: 100 };

  it("contains an interior point", () => {
    expect(rectContainsPoint(rect, { x: 50, y: 50 })).toBe(true);
  });

  it("includes points exactly on the edges and corners", () => {
    expect(rectContainsPoint(rect, { x: 0, y: 0 })).toBe(true);
    expect(rectContainsPoint(rect, { x: 100, y: 100 })).toBe(true);
    expect(rectContainsPoint(rect, { x: 0, y: 50 })).toBe(true);
    expect(rectContainsPoint(rect, { x: 100, y: 0 })).toBe(true);
  });

  it("excludes points just outside", () => {
    expect(rectContainsPoint(rect, { x: -1, y: 50 })).toBe(false);
    expect(rectContainsPoint(rect, { x: 101, y: 50 })).toBe(false);
    expect(rectContainsPoint(rect, { x: 50, y: 101 })).toBe(false);
  });
});

describe("nodesInScreenRect", () => {
  // Node id → world position (world coords are irrelevant here; the stub projector
  // maps them straight to screen coords so we test membership, not projection).
  const world: Record<string, Vector3Like> = {
    inside: { x: 50, y: 50, z: 0 },
    edge: { x: 0, y: 0, z: 0 },
    outside: { x: 500, y: 500, z: 0 },
    behind: { x: 40, y: 40, z: 0 },
    missing: { x: 10, y: 10, z: 0 },
  };
  const rect = { minX: 0, minY: 0, maxX: 100, maxY: 100 };

  const readWorldPosition = (id: string): Vector3Like | null =>
    id === "no-pos" ? null : world[id] ?? null;

  // Identity projector, except "behind" returns null (behind the camera).
  const project = (w: Vector3Like): PixelPoint | null =>
    w === world.behind ? null : { x: w.x, y: w.y };

  it("keeps interior + edge nodes and drops outside nodes", () => {
    const hits = nodesInScreenRect(
      rect,
      ["inside", "edge", "outside"],
      readWorldPosition,
      project,
    );
    expect(hits.sort()).toEqual(["edge", "inside"]);
  });

  it("skips nodes that fail to project (behind the camera)", () => {
    const hits = nodesInScreenRect(rect, ["inside", "behind"], readWorldPosition, project);
    expect(hits).toEqual(["inside"]);
  });

  it("skips nodes with no readable world position", () => {
    const hits = nodesInScreenRect(rect, ["inside", "no-pos"], readWorldPosition, project);
    expect(hits).toEqual(["inside"]);
  });

  it("returns empty for an empty candidate set", () => {
    expect(nodesInScreenRect(rect, [], readWorldPosition, project)).toEqual([]);
  });
});
