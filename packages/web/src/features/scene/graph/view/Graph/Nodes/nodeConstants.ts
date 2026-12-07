import { computeDegreeScale } from "./runtime/computeDegreeScale";

import type { NodeStyle, NodeVisualState } from "@/shared/types/visualState";

/**
 * Radius of the node sphere before its degree scale. Small, like the
 * grouping prototype's dots (#128), and a quarter bigger since #131 so the
 * smallest ones still read: a leaf's radius is about 3.1 world units and the
 * largest hub's about 11, against links about 200 units long.
 */
export const NODE_GEOMETRY_RADIUS = 1.125;

/**
 * The radius the dot of a node with `links` links draws at, at rest: the sphere's radius times its
 * degree scale (`writeNodeInstance`), before any state or salience boost. A layout that gives
 * each node room reads it, so its spacing follows the dot when the dot's size changes (#207).
 */
export const nodeDotRadius = (links: number): number => NODE_GEOMETRY_RADIUS * computeDegreeScale(Math.max(1, links));

/**
 * How much larger a dot draws for its centrality salience: a top hub (salience 1) draws at
 * (1 + boost) times its degree scale, a node with none at the degree scale itself
 * (`writeNodeInstance`). Salience is painted a frame after the topology it is ranked from, so a
 * layout cannot read who has it; what it can do is leave every dot room for the full boost.
 */
export const NODE_SALIENCE_SCALE_BOOST = 0.6;

/**
 * Radius of the hover-pick sphere before the same degree scale: the size nodes
 * drew at before they shrank, so the dots stay as easy to hover (and click,
 * see `instancedNodeRaycast.ts`) as the old spheres were.
 */
export const NODE_HOVER_TARGET_RADIUS = 4;

/**
 * Per-state styles. `emissive` is emphasis rather than glow (see
 * `InstancedNodesMaterial`): up to the hovered value a node's rim widens and
 * lifts, from there to the active value the rim becomes the signal ring.
 */
export const DEFAULT_NODE_STYLES: Record<
  NodeVisualState,
  Omit<NodeStyle, "state">
> = {
  // Labels are hidden until selection.
  default: {
    // Fully opaque so the hashed-dither stays invisible on normal nodes;
    // screen-door translucency is reserved for the dimmed/background state.
    opacity: 1,
    emissive: 0,
    sizeMultiplier: 1,
    labelScale: 0,
  },
  previewed: {
    opacity: 1,
    emissive: 0.6,
    sizeMultiplier: 1.2,
    labelScale: 0,
  },
  hovered: {
    opacity: 1,
    emissive: 1.5,
    sizeMultiplier: 1.5,
    labelScale: 1,
  },
  active: {
    opacity: 1,
    emissive: 2.0,
    sizeMultiplier: 1.4,
    labelScale: 1,
  },
  dimmed: {
    opacity: 0.3,
    emissive: 0.05,
    sizeMultiplier: 0.8,
    labelScale: 0,
  },
  hidden: {
    opacity: 0,
    emissive: 0,
    sizeMultiplier: 0,
    labelScale: 0,
  },
};
