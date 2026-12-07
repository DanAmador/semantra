import { OrthographicCamera, PerspectiveCamera } from "three";
import { describe, expect, it } from "vitest";

import { worldUnitsPerPixel } from "./screenRadiusFloor";

describe("worldUnitsPerPixel", () => {
  it("in perspective, grows with depth: the view's height at that depth over the canvas's", () => {
    const camera = new PerspectiveCamera(90, 1, 0.1, 1000);
    camera.updateProjectionMatrix();
    // A 90 degree view is 2 units high per unit of depth.
    expect(worldUnitsPerPixel(camera, 100, 800)).toBeCloseTo(200 / 800, 6);
    expect(worldUnitsPerPixel(camera, 200, 800)).toBeCloseTo(400 / 800, 6);
  });

  it("in the orthographic lens, is the frustum's height over the canvas's at any depth", () => {
    const camera = new OrthographicCamera(-200, 200, 200, -200, 0.1, 1000);
    camera.updateProjectionMatrix();
    expect(worldUnitsPerPixel(camera, 10, 800)).toBeCloseTo(400 / 800, 6);
    expect(worldUnitsPerPixel(camera, 5000, 800)).toBeCloseTo(400 / 800, 6);
  });

  it("can't say without a camera, a canvas, or a point in front of the camera", () => {
    const camera = new PerspectiveCamera(90, 1, 0.1, 1000);
    camera.updateProjectionMatrix();
    expect(worldUnitsPerPixel(null, 100, 800)).toBeNull();
    expect(worldUnitsPerPixel(camera, 100, 0)).toBeNull();
    expect(worldUnitsPerPixel(camera, -5, 800)).toBeNull();
  });
});
