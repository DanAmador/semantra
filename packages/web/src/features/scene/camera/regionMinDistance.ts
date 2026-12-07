/**
 * Fraction of a region's own radius used as its close-up `minDistance` floor
 * (task 09 fix round 3 minor: `OrbitTarget.radius` was carried but never
 * read — the doc claimed "relaxes proportionately" while the actual value
 * was a flat 2, identical to a single-node focus). A larger region can
 * still be over-zoomed past a flat 2, so this scales with what's actually
 * being framed instead.
 */
export const REGION_MIN_DISTANCE_FACTOR = 0.5;

/** Floor matching the existing single-node close-up value, so a tiny or
 * zero-radius region (e.g. one live node out of a requested set) still gets
 * a sensible minimum rather than collapsing to (near) zero. */
export const MIN_CLOSE_DISTANCE = 2;

/**
 * The `minDistance` a "region" `OrbitTarget` (a node-SET focus, task 09)
 * should relax to — proportional to the framed sphere's own radius, floored
 * at `MIN_CLOSE_DISTANCE`. Shared by `useCameraConstraints.ts` (the ongoing
 * per-frame relaxation) and `CameraFocusHandler.ts` (the one-time
 * synchronous pre-fit application, see `cameraDirector.ts`'s
 * `minDistanceOverride`) so the two can never drift into different values
 * for the same orbit target.
 */
export const minDistanceForRegionRadius = (radius: number): number =>
  Math.max(MIN_CLOSE_DISTANCE, radius * REGION_MIN_DISTANCE_FACTOR);
