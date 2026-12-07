const MAX_DISTANCE_FLOOR = 400;
const MAX_DISTANCE_RADIUS_MULTIPLIER = 6;

/**
 * The camera's zoom-out ceiling for a graph whose bounding sphere has this radius:
 * roughly 6x the radius, with a floor so a tiny/empty graph still gets room to orbit.
 * Pure and framework-free so camera-constraint clamping, fly-to framing, and
 * result-framing can all derive their "how far out is too far" number from one place
 * instead of re-guessing a magic constant per call site.
 *
 * `aspect` is the canvas's width over its height. The 6 is for a landscape canvas, where
 * the height is the short side; on a portrait one (a phone) the width is, and the camera
 * sees `aspect` times as little across, so it needs `1 / aspect` times as far to show the
 * same graph. Without it a phone's Fit landed on the limit with the graph cut off at both
 * sides.
 */
export const maxDistanceForRadius = (radius: number, aspect = 1): number =>
  Math.max(
    MAX_DISTANCE_FLOOR,
    (MAX_DISTANCE_RADIUS_MULTIPLIER * radius) / Math.min(1, Math.max(aspect, 0.25)),
  );
