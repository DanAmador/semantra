import { Sphere, Vector3, type Vector3Like } from "three";

/**
 * Node-count threshold at/above which a framed sphere's radius is computed
 * robustly (H2: "fit frames the body of the graph, not its outliers") rather
 * than as the full bounding sphere. Below this, a handful of points is
 * usually an intentional small selection — a 3-node selection must still
 * show all three — so the full sphere (every point included, however far)
 * still applies.
 */
export const ROBUST_RADIUS_NODE_THRESHOLD = 20;

/**
 * Percentile (nearest-rank) of per-point distance-from-centroid used for the
 * robust radius once `ROBUST_RADIUS_NODE_THRESHOLD` is met.
 */
export const ROBUST_RADIUS_PERCENTILE = 0.95;

/**
 * Nearest-rank Pth percentile of `values` (unsorted, non-empty). Pure. Uses
 * nearest-rank (not interpolated) so the result is always one of the actual
 * measured values, never one that was never observed. `percentile` is a
 * fraction in (0, 1].
 */
export const nearestRankPercentile = (values: readonly number[], percentile: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil(percentile * sorted.length);
  const index = Math.min(sorted.length, Math.max(1, rank)) - 1;
  return sorted[index];
};

/**
 * Bounding sphere of `points`, robust to a handful of outliers once there are
 * at least `ROBUST_RADIUS_NODE_THRESHOLD` of them (H2): centroid (the mean
 * position, not a box center) plus the 95th-percentile (nearest-rank)
 * distance from it, so a few nodes physics has flung far away don't shrink
 * the frame down to a dot. Below the threshold, the plain full bounding
 * sphere (three.js `Sphere.setFromPoints`) — identical to the pre-H2
 * behavior every small selection/result/focus already relied on.
 *
 * Null for no points (nothing to frame). The caller's shared clamp
 * (`clampFramingSphere`) still applies the existing framing floor on top of
 * whatever this returns — this function never applies it itself.
 */
export const robustBoundingSphere = (points: readonly Vector3Like[]): Sphere | null => {
  if (points.length === 0) return null;

  if (points.length < ROBUST_RADIUS_NODE_THRESHOLD) {
    return new Sphere().setFromPoints(points.map((p) => new Vector3(p.x, p.y, p.z)));
  }

  const centroid = new Vector3();
  for (const p of points) centroid.add(new Vector3(p.x, p.y, p.z));
  centroid.divideScalar(points.length);

  const distances = points.map((p) => centroid.distanceTo(new Vector3(p.x, p.y, p.z)));
  const radius = nearestRankPercentile(distances, ROBUST_RADIUS_PERCENTILE);

  return new Sphere(centroid, radius);
};
