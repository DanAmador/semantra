// Pure-math coverage for `worldUnitsPerScreenPixel`, proving it reproduces the exact inline
// formulas shared by DraggableLabel, LabelInjector, and NodeStatusOverlay for both camera
// families, plus the degenerate-viewport-height case (see module doc for why).
import { Camera, OrthographicCamera, PerspectiveCamera } from "three";
import { describe, expect, it } from "vitest";

import { worldUnitsPerScreenPixel } from "./screenScale";

describe("worldUnitsPerScreenPixel", () => {
  describe("orthographic camera", () => {
    it("matches the inline formula (top - bottom) / zoom / viewportHeight", () => {
      const camera = new OrthographicCamera(-100, 100, 50, -30, 0.1, 5000);
      camera.zoom = 2;
      const viewportHeightPx = 900;
      const distance = 1234; // orthographic branch must ignore distance entirely

      const expected = (camera.top - camera.bottom) / camera.zoom / viewportHeightPx;
      expect(worldUnitsPerScreenPixel(camera, distance, viewportHeightPx)).toBe(expected);
      // Byte-equivalence to the pre-extraction inline numbers (top=50, bottom=-30, zoom=2, height=900).
      expect(worldUnitsPerScreenPixel(camera, distance, viewportHeightPx)).toBeCloseTo(
        80 / 2 / 900,
        15,
      );
    });

    it("ignores distance changes (orthographic size is zoom-only)", () => {
      const camera = new OrthographicCamera(-10, 10, 10, -10, 0.1, 1000);
      camera.zoom = 1;
      const a = worldUnitsPerScreenPixel(camera, 10, 800);
      const b = worldUnitsPerScreenPixel(camera, 99999, 800);
      expect(a).toBe(b);
    });

    it("default zoom of 1 divides by 1 (no silent scale)", () => {
      const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
      const viewportHeightPx = 500;
      expect(worldUnitsPerScreenPixel(camera, 0, viewportHeightPx)).toBeCloseTo(
        (1 - -1) / 1 / 500,
        15,
      );
    });
  });

  describe("perspective camera", () => {
    it("matches the inline formula 2 * distance * tan(fov/2) / viewportHeight", () => {
      const camera = new PerspectiveCamera(35, 16 / 9, 0.1, 10000);
      const distance = 1000;
      const viewportHeightPx = 900;

      const fovYRad = (camera.fov * Math.PI) / 180;
      const expected = (2 * distance * Math.tan(fovYRad / 2)) / viewportHeightPx;
      expect(worldUnitsPerScreenPixel(camera, distance, viewportHeightPx)).toBe(expected);
    });

    it("reproduces DraggableLabel's own REFERENCE_WORLD_UNITS_PER_PX derivation (fov=35, distance=1000, height=900 => ~0.70)", () => {
      const camera = new PerspectiveCamera(35, 1, 0.1, 10000);
      const result = worldUnitsPerScreenPixel(camera, 1000, 900);
      expect(result).toBeCloseTo(0.7, 2);
    });

    it("scales linearly with distance", () => {
      const camera = new PerspectiveCamera(50, 1, 0.1, 10000);
      const at100 = worldUnitsPerScreenPixel(camera, 100, 800);
      const at200 = worldUnitsPerScreenPixel(camera, 200, 800);
      expect(at200).toBeCloseTo(at100 * 2, 12);
    });
  });

  describe("camera that is neither orthographic nor perspective", () => {
    it("falls back to the perspective formula with the documented default 50deg fov", () => {
      const camera = new Camera();
      const distance = 500;
      const viewportHeightPx = 900;

      const fovYRad = (50 * Math.PI) / 180;
      const expected = (2 * distance * Math.tan(fovYRad / 2)) / viewportHeightPx;
      expect(worldUnitsPerScreenPixel(camera, distance, viewportHeightPx)).toBe(expected);
    });
  });

  describe("degenerate viewport height (no site ever special-cased this)", () => {
    it("orthographic: zero height propagates Infinity uncaught", () => {
      const camera = new OrthographicCamera(-10, 10, 10, -10, 0.1, 1000);
      expect(worldUnitsPerScreenPixel(camera, 0, 0)).toBe(Infinity);
    });

    it("perspective: zero height propagates Infinity uncaught", () => {
      const camera = new PerspectiveCamera(50, 1, 0.1, 1000);
      expect(worldUnitsPerScreenPixel(camera, 500, 0)).toBe(Infinity);
    });

    it("perspective: zero distance with zero height propagates NaN uncaught", () => {
      const camera = new PerspectiveCamera(50, 1, 0.1, 1000);
      expect(worldUnitsPerScreenPixel(camera, 0, 0)).toBeNaN();
    });

    it("negative height propagates a negative (sign-flipped) result uncaught", () => {
      const camera = new OrthographicCamera(-10, 10, 10, -10, 0.1, 1000);
      expect(worldUnitsPerScreenPixel(camera, 0, -900)).toBeLessThan(0);
    });
  });
});
