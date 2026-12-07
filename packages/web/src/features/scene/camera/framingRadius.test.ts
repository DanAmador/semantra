import { Sphere, Vector3 } from "three";
import { describe, expect, it } from "vitest";

import {
  FRAMING_RADIUS_FLOOR,
  NODE_RADIUS_FRAMING_MULTIPLIER,
  SCENE_RADIUS_FRAMING_FRACTION,
  clampFramingSphere,
  minimumFramingRadius,
} from "./framingRadius";

describe("minimumFramingRadius", () => {
  it("is the floor when nothing is known about the scene", () => {
    expect(minimumFramingRadius()).toBe(FRAMING_RADIUS_FLOOR);
    expect(minimumFramingRadius({ nodeVisualRadius: 0, sceneRadius: 0 })).toBe(
      FRAMING_RADIUS_FLOOR
    );
  });

  it("grows with the framed node's own size, so a big hub still reads as a node", () => {
    const hub = FRAMING_RADIUS_FLOOR; // far bigger than any real node, to isolate the term
    expect(minimumFramingRadius({ nodeVisualRadius: hub, sceneRadius: 0 })).toBe(
      NODE_RADIUS_FRAMING_MULTIPLIER * hub
    );
  });

  it("grows with the scene, so a lone node in a big graph keeps some of its neighbourhood", () => {
    const sceneRadius = (FRAMING_RADIUS_FLOOR / SCENE_RADIUS_FRAMING_FRACTION) * 3;
    expect(minimumFramingRadius({ nodeVisualRadius: 0, sceneRadius })).toBeCloseTo(
      SCENE_RADIUS_FRAMING_FRACTION * sceneRadius
    );
  });

  it("ignores non-finite or negative scale inputs rather than poisoning the floor", () => {
    expect(minimumFramingRadius({ nodeVisualRadius: Number.NaN, sceneRadius: -50 })).toBe(
      FRAMING_RADIUS_FLOOR
    );
    expect(
      minimumFramingRadius({ nodeVisualRadius: Number.POSITIVE_INFINITY, sceneRadius: 0 })
    ).toBe(FRAMING_RADIUS_FLOOR);
  });
});

describe("clampFramingSphere", () => {
  it("gives a single node (zero-radius sphere) the floor, keeping its center", () => {
    const sphere = clampFramingSphere(new Sphere(new Vector3(5, 6, 7), 0));
    expect(sphere.radius).toBe(FRAMING_RADIUS_FLOOR);
    expect(sphere.center.toArray()).toEqual([5, 6, 7]);
  });

  it("gives two nodes sitting close together the floor", () => {
    const sphere = new Sphere().setFromPoints([new Vector3(0, 0, 0), new Vector3(12, 0, 0)]);
    clampFramingSphere(sphere, { nodeVisualRadius: 15, sceneRadius: 400 });
    expect(sphere.radius).toBe(FRAMING_RADIUS_FLOOR);
    expect(sphere.center.x).toBeCloseTo(6);
  });

  it("leaves a sphere that is already large enough untouched", () => {
    const sphere = new Sphere(new Vector3(1, 2, 3), 2000);
    clampFramingSphere(sphere, { nodeVisualRadius: 15, sceneRadius: 5000 });
    expect(sphere.radius).toBe(2000);
    expect(sphere.center.toArray()).toEqual([1, 2, 3]);
  });

  it("returns the same sphere it was given (clamps in place)", () => {
    const sphere = new Sphere(new Vector3(), 1);
    expect(clampFramingSphere(sphere)).toBe(sphere);
  });
});
