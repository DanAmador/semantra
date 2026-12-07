/** Links a node can have before its links start to fade (spec 147). */
export const HUB_FADE_FREE = 80;
export const HUB_FADE_FLOOR = 0.22;

/**
 * How much a link at rest fades with its crowd: `clamp(sqrt(80 / d), 0.22, 1)`, `d` the larger of
 * its two ends' number of links. A hub's hundreds of links stop fusing into solid beams. The shader
 * applies it only at rest, so a hovered link and a hovered or selected node's neighbourhood keep
 * their emphasis.
 */
export const hubFade = (degree: number): number =>
  Math.min(1, Math.max(HUB_FADE_FLOOR, Math.sqrt(HUB_FADE_FREE / Math.max(degree, 1))));
