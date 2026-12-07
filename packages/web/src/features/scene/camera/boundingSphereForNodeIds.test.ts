import { describe, expect, it } from "vitest";

import { boundingSphereForNodeIds } from "./boundingSphereForNodeIds";
import {
  FRAMING_RADIUS_FLOOR,
  NODE_RADIUS_FRAMING_MULTIPLIER,
  SCENE_RADIUS_FRAMING_FRACTION,
} from "./framingRadius";

describe("boundingSphereForNodeIds", () => {
  it("returns null when no id resolves to a position (empty scene)", () => {
    expect(boundingSphereForNodeIds([], () => null)).toBeNull();
    expect(boundingSphereForNodeIds(["missing"], () => null)).toBeNull();
  });

  it("skips ids with no live position rather than failing the whole frame", () => {
    const positions = new Map([["a", { x: -100, y: 0, z: 0 }], ["c", { x: 100, y: 0, z: 0 }]]);
    const sphere = boundingSphereForNodeIds(
      ["a", "hidden-b", "c"],
      (id) => positions.get(id) ?? null
    );

    expect(sphere).not.toBeNull();
    expect(sphere!.center.x).toBeCloseTo(0);
  });

  it("encompasses every resolved point", () => {
    const positions = new Map([
      ["a", { x: -200, y: 0, z: 0 }],
      ["b", { x: 200, y: 0, z: 0 }],
      ["c", { x: 0, y: 200, z: 0 }],
    ]);
    const sphere = boundingSphereForNodeIds(positions.keys(), (id) => positions.get(id) ?? null);

    expect(sphere).not.toBeNull();
    for (const position of positions.values()) {
      const distance = Math.hypot(
        position.x - sphere!.center.x,
        position.y - sphere!.center.y,
        position.z - sphere!.center.z
      );
      expect(distance).toBeLessThanOrEqual(sphere!.radius + 1e-6);
    }
  });

  it("floors the radius so a single node still gets breathing room", () => {
    const sphere = boundingSphereForNodeIds(["only"], () => ({ x: 5, y: 5, z: 5 }));

    expect(sphere).not.toBeNull();
    expect(sphere!.radius).toBe(FRAMING_RADIUS_FLOOR);
    expect(sphere!.center.x).toBeCloseTo(5);
  });

  it("floors the radius when every resolved point is coincident", () => {
    const sphere = boundingSphereForNodeIds(["a", "b"], () => ({ x: 1, y: 2, z: 3 }));

    expect(sphere).not.toBeNull();
    expect(sphere!.radius).toBe(FRAMING_RADIUS_FLOOR);
  });

  it("scales the minimum with the framed node's size and the scene's size (shared framing clamp)", () => {
    const bigNode = boundingSphereForNodeIds(["hub"], () => ({ x: 0, y: 0, z: 0 }), {
      nodeVisualRadius: 40,
      sceneRadius: 0,
    });
    expect(bigNode!.radius).toBe(NODE_RADIUS_FRAMING_MULTIPLIER * 40);

    const bigScene = boundingSphereForNodeIds(
      ["a", "b"],
      (id) => ({ x: id === "a" ? 0 : 10, y: 0, z: 0 }),
      { nodeVisualRadius: 0, sceneRadius: 6000 }
    );
    expect(bigScene!.radius).toBeCloseTo(SCENE_RADIUS_FRAMING_FRACTION * 6000);
  });

  it("never shrinks a legitimately larger sphere down to the floor", () => {
    const positions = new Map([
      ["a", { x: -1000, y: 0, z: 0 }],
      ["b", { x: 1000, y: 0, z: 0 }],
    ]);
    const sphere = boundingSphereForNodeIds(positions.keys(), (id) => positions.get(id) ?? null, {
      nodeVisualRadius: 15,
      sceneRadius: 1000,
    });

    expect(sphere!.radius).toBeCloseTo(1000);
  });

  it("H2 fix round 1 (controller ruling): a 30-node result set with 3 far nodes still frames ALL 30 — the robust percentile is Fit-only, never applied here", () => {
    const positions = new Map<string, { x: number; y: number; z: number }>();
    for (let i = 0; i < 27; i += 1) {
      const angle = (2 * Math.PI * i) / 27;
      positions.set(`core-${i}`, { x: Math.cos(angle) * 100, y: Math.sin(angle) * 100, z: 0 });
    }
    for (let i = 0; i < 3; i += 1) {
      const angle = (2 * Math.PI * i) / 3;
      positions.set(`far-${i}`, { x: Math.cos(angle) * 1000, y: Math.sin(angle) * 1000, z: 0 });
    }
    expect(positions.size).toBe(30);

    const sphere = boundingSphereForNodeIds(positions.keys(), (id) => positions.get(id) ?? null);

    expect(sphere).not.toBeNull();
    // Every one of the 30 nodes — core AND the 3 far ones — is in frame
    // (#57's "frame every result" contract): nothing here may silently
    // exclude a genuine result node the way Fit's own percentile does.
    for (const position of positions.values()) {
      const distance = Math.hypot(
        position.x - sphere!.center.x,
        position.y - sphere!.center.y,
        position.z - sphere!.center.z
      );
      expect(distance).toBeLessThanOrEqual(sphere!.radius + 1e-6);
    }
    // The far nodes actually drove the radius up (proves this isn't
    // accidentally passing because the radius happens to be big for some
    // other reason) — a robust/percentile radius here would have stayed
    // close to 100.
    expect(sphere!.radius).toBeGreaterThan(900);
  });

  it("stays the full sphere below the 20-node threshold (a small selection still shows every id)", () => {
    const positions = new Map([
      ["a", { x: -1000, y: 0, z: 0 }],
      ["b", { x: 1000, y: 0, z: 0 }],
      ["c", { x: 0, y: 1000, z: 0 }],
    ]);
    const sphere = boundingSphereForNodeIds(positions.keys(), (id) => positions.get(id) ?? null);

    expect(sphere).not.toBeNull();
    for (const position of positions.values()) {
      const distance = Math.hypot(
        position.x - sphere!.center.x,
        position.y - sphere!.center.y,
        position.z - sphere!.center.z
      );
      expect(distance).toBeLessThanOrEqual(sphere!.radius + 1e-6);
    }
  });
});
