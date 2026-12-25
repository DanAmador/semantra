// Degree -> node-scale curve: scale = min(max, log2(edgeCount + 1) * SLOPE + BASE).

import { NODE_SIZE_SHARE_PROPERTY } from "@/entities/query/lib/importedConnector/nodeSizes";

/** Multiplier applied to the log2 term. */
export const DEGREE_SCALE_SLOPE = 1.5;
/** Constant offset added after the log2 term. */
export const DEGREE_SCALE_BASE = 1.25;
/** Default cap on the resulting scale. */
export const DEGREE_SCALE_MAX = 6;

export interface ComputeDegreeScaleOptions {
  /** Upper bound on the returned scale. Defaults to {@link DEGREE_SCALE_MAX}. */
  max?: number;
}

/** Computes the degree-driven scale for a node. Pure and allocation-free; safe in the
 * per-frame render loop. */
export function computeDegreeScale(
  edgeCount: number,
  { max = DEGREE_SCALE_MAX }: ComputeDegreeScaleOptions = {}
): number {
  return Math.min(
    max,
    Math.log2(edgeCount + 1) * DEGREE_SCALE_SLOPE + DEGREE_SCALE_BASE
  );
}

/**
 * The link count a node is drawn at: a leaf-collapsed node draws as large as the links it stands
 * for (`frozenVisualEdgeCount`). The instance writer, the pick radius agree on it through here.
 */
export function visualEdgeCount(node: {
  edgeCount?: number;
  frozenVisualEdgeCount?: number;
  isCollapsed?: boolean;
}): number {
  return Math.max(1, node.isCollapsed === true ? (node.frozenVisualEdgeCount ?? node.edgeCount ?? 1) : (node.edgeCount ?? 1));
}

/**
 * How much a folded hub grows per doubling of the members it holds (ticket semantra/supernodes/044
 * set 0.15 and a cap of 3; 045 tuned them against the Graphify graph's hubs, 33,446 nodes, whose
 * Groups hold from 2 to 2,615 members): at the finest rung the median hub holds 4 and the 90th
 * percentile 13, at the coarsest the median holds 30 and the 90th percentile 585. At 0.15 those
 * drew 1.30, 1.56, 1.74 and 2.38 times: the top tenth of the coarsest hubs, with twenty times the
 * members of its median, drew a third bigger. At 0.2 they draw 1.40, 1.74, 1.98 and 2.84.
 */
export const FOLD_HUB_SCALE_SLOPE = 0.2;
/**
 * The most a folded hub grows, on top of the degree scale. The Graphify graph's biggest Group
 * (2,615 members) draws at 3.3 times, so the cap leaves room above it; it binds only past 32,000
 * members, a Group that is the whole graph.
 */
export const FOLD_HUB_SCALE_MAX = 4;

/**
 * The factor a folded Group's hub draws larger by, for the members it holds (`foldMemberCount`);
 * 1 for a node that holds none. It is its own factor, not more links fed to the degree curve: a hub
 * is its Group's best-linked member, so it is at that curve's cap long before the fold (about 8
 * links), and members added there would change nothing the eye can see. Bounded, so a Group of
 * thousands does not swallow the Scene. The fold does not use `isCollapsed`: that flag is the leaf
 * fold's, and a hub can be leaf-folded and community-folded at once. The instance writer, the pick
 * radius and the tree layout's room all read it.
 */
export function foldHubScale(foldMemberCount: number | undefined): number {
  if (foldMemberCount === undefined || foldMemberCount < 2) return 1;
  return Math.min(FOLD_HUB_SCALE_MAX, 1 + FOLD_HUB_SCALE_SLOPE * Math.log2(foldMemberCount));
}

/** The scale of a node whose Dataset sizes it by a count: the least and the most it draws at. */
export const COUNT_SCALE_MIN = 3;
export const COUNT_SCALE_MAX = 24;

/**
 * The scale a node draws at for the count its Dataset sizes it by (#276), from its share of the
 * largest count; undefined for every other node, which sizes by links. The square root, so a
 * dot's area follows the count and the small ones stay visible. It stands for all of the node's
 * size: no link count, fold factor or salience boost on top.
 */
export function countScale(node: { properties?: Readonly<Record<string, unknown>> | null }): number | undefined {
  const share = node.properties?.[NODE_SIZE_SHARE_PROPERTY];
  if (typeof share !== "number") return undefined;
  return COUNT_SCALE_MIN + (COUNT_SCALE_MAX - COUNT_SCALE_MIN) * Math.sqrt(Math.min(1, Math.max(0, share)));
}
