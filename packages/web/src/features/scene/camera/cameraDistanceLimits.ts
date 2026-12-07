import { minDistanceForRegionRadius } from "@/features/scene/camera/regionMinDistance";
import type { OrbitTarget } from "@/shared/store/cameraControlsStore";

/**
 * The closest the camera may get to its orbit pivot, in world units, unless a
 * perspective close-up of one node is asked for.
 *
 * In the default orthographic lens the distance to the pivot IS the zoom
 * level (`CameraLensTransition` sizes the frustum as distance × tan(fov/2)),
 * so this is the strongest zoom-in: a view about 63 units tall, where a
 * default node (radius about 11) fills about a third of the screen (60 was
 * tried live: a node filled more than half of it). Before, the
 * orthographic limit was -100000 after any focus: a few wheel ticks took the
 * camera to 1-2 units from the pivot (a blank screen, and panning at 1:1
 * against a 1-unit distance barely moved). In perspective it replaces the old
 * "graph radius + 100" floor, which stopped every zoom-in about a graph
 * radius away, so the graph itself could never be approached.
 */
export const MIN_ZOOM_DISTANCE = 100;

/** Perspective close-up of a double-clicked node (unchanged behaviour). */
export const PERSPECTIVE_NODE_MIN_DISTANCE = 2;

export interface CameraDistanceLimits {
  minDistance: number;
  maxDistance: number;
}

/**
 * Min/max camera-to-pivot distance for the current lens and focus. The same
 * zoom range applies in both lenses; only a perspective node close-up and a
 * perspective region focus (task 09's proportional relaxation) differ.
 * `maxDistance` is the graph-sized ceiling `useCameraConstraints` already
 * eases toward (`maxDistanceForRadius`), now shared by the orthographic lens,
 * which used to zoom out without limit.
 */
export const resolveCameraDistanceLimits = ({
  isPerspective,
  orbitTarget,
  maxDistance,
}: {
  isPerspective: boolean;
  orbitTarget: OrbitTarget | null;
  maxDistance: number;
}): CameraDistanceLimits => {
  let minDistance = MIN_ZOOM_DISTANCE;
  if (isPerspective && orbitTarget?.kind === "node") {
    minDistance = PERSPECTIVE_NODE_MIN_DISTANCE;
  } else if (isPerspective && orbitTarget?.kind === "region") {
    minDistance = Math.max(MIN_ZOOM_DISTANCE, minDistanceForRegionRadius(orbitTarget.radius ?? 0));
  }
  return { minDistance: Math.min(minDistance, maxDistance), maxDistance };
};
