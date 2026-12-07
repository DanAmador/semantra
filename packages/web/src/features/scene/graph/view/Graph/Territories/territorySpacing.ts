/** How many nodes the spacing estimate measures from; enough for a stable median, cheap at 5,000 nodes. */
const DEFAULT_SAMPLE_SIZE = 96;
const STRIDE = 4;

/**
 * The typical world-space distance between neighbouring nodes: the median
 * nearest-neighbour distance over an evenly spread sample of the given slots
 * (each measured against every slot). The territory reach is a multiple of
 * this, which is what keeps territories in world units: the same size against
 * their nodes at any zoom.
 *
 * `positions` is the node pool's layout (x, y, z, opacity per slot). Returns
 * null for fewer than two distinct positions.
 */
export const estimateTypicalSpacing = (
  positions: Float32Array,
  slots: ArrayLike<number>,
  sampleSize = DEFAULT_SAMPLE_SIZE,
): number | null => {
  const count = slots.length;
  if (count < 2) return null;

  const samples = Math.min(count, Math.max(1, sampleSize));
  const stride = count / samples;
  const nearest: number[] = [];

  for (let s = 0; s < samples; s += 1) {
    const from = slots[Math.floor(s * stride)]! * STRIDE;
    const x = positions[from]!;
    const y = positions[from + 1]!;
    const z = positions[from + 2]!;
    let best = Number.POSITIVE_INFINITY;
    for (let k = 0; k < count; k += 1) {
      const to = slots[k]! * STRIDE;
      const dx = positions[to]! - x;
      const dy = positions[to + 1]! - y;
      const dz = positions[to + 2]! - z;
      const d2 = dx * dx + dy * dy + dz * dz;
      // Zero is the node itself (or a node stacked on it): not a neighbour.
      if (d2 > 0 && d2 < best) best = d2;
    }
    if (Number.isFinite(best)) nearest.push(Math.sqrt(best));
  }

  if (nearest.length === 0) return null;
  nearest.sort((a, b) => a - b);
  const mid = nearest.length >> 1;
  return nearest.length % 2 === 1 ? nearest[mid]! : (nearest[mid - 1]! + nearest[mid]!) / 2;
};

/**
 * The fewest screen pixels the typical spacing ever counts as (owner, 2026-09-29). Zoomed in,
 * territories keep their size against their nodes; zoomed out on a big model, where neighbours
 * sit a pixel or two apart, the spacing stops shrinking here so the reach still spans something
 * and the territories merge into one region per Group instead of vanishing.
 */
export const TERRITORY_MIN_SPACING_PX = 10;

/** The spacing a territory's reach multiplies: the layout's own, floored on screen. */
export const screenFlooredSpacing = (
  worldSpacing: number,
  worldUnitsPerPixel: number,
  minPx = TERRITORY_MIN_SPACING_PX,
): number => {
  const floor = Number.isFinite(worldUnitsPerPixel) && worldUnitsPerPixel > 0 ? minPx * worldUnitsPerPixel : 0;
  return Math.max(worldSpacing, floor);
};
