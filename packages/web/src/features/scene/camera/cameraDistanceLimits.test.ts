import { describe, expect, it } from "vitest";

import {
  MIN_ZOOM_DISTANCE,
  PERSPECTIVE_NODE_MIN_DISTANCE,
  resolveCameraDistanceLimits,
} from "./cameraDistanceLimits";
import { minDistanceForRegionRadius } from "./regionMinDistance";

const node = { kind: "node", nodeId: "n", position: { x: 0, y: 0, z: 0 } } as const;
const region = (radius: number) =>
  ({ kind: "region", nodeId: null, position: { x: 0, y: 0, z: 0 }, radius }) as const;

describe("resolveCameraDistanceLimits", () => {
  describe("orthographic (the default lens): distance to the pivot IS the zoom level", () => {
    it("never lets a zoom collapse onto the pivot, whatever is focused", () => {
      // The old ortho branch allowed -100000 after any focus, so six wheel
      // ticks took the camera 1-2 units from the pivot: a blank screen.
      for (const orbitTarget of [null, node, region(300)]) {
        const limits = resolveCameraDistanceLimits({
          isPerspective: false,
          orbitTarget,
          maxDistance: 4000,
        });
        expect(limits.minDistance).toBe(MIN_ZOOM_DISTANCE);
      }
    });

    it("zooms out no further than the same graph-sized ceiling as perspective", () => {
      const limits = resolveCameraDistanceLimits({
        isPerspective: false,
        orbitTarget: null,
        maxDistance: 4000,
      });
      expect(limits.maxDistance).toBe(4000);
    });
  });

  describe("perspective", () => {
    it("with no focus, lets the user zoom into the graph (no longer held a graph radius away)", () => {
      const limits = resolveCameraDistanceLimits({
        isPerspective: true,
        orbitTarget: null,
        maxDistance: 4000,
      });
      expect(limits.minDistance).toBe(MIN_ZOOM_DISTANCE);
      expect(limits.maxDistance).toBe(4000);
    });

    it("keeps close inspection of a focused node", () => {
      expect(
        resolveCameraDistanceLimits({ isPerspective: true, orbitTarget: node, maxDistance: 4000 })
          .minDistance
      ).toBe(PERSPECTIVE_NODE_MIN_DISTANCE);
    });

    it("keeps a framed region's proportional relaxation, never under the floor", () => {
      expect(
        resolveCameraDistanceLimits({
          isPerspective: true,
          orbitTarget: region(400),
          maxDistance: 4000,
        }).minDistance
      ).toBe(minDistanceForRegionRadius(400));
      expect(
        resolveCameraDistanceLimits({
          isPerspective: true,
          orbitTarget: region(10),
          maxDistance: 4000,
        }).minDistance
      ).toBe(MIN_ZOOM_DISTANCE);
    });
  });

  it("the floor never exceeds the ceiling (a tiny scene can still be zoomed)", () => {
    const limits = resolveCameraDistanceLimits({
      isPerspective: false,
      orbitTarget: null,
      maxDistance: 30,
    });
    expect(limits.minDistance).toBeLessThanOrEqual(limits.maxDistance);
  });
});
