import type { Vector3Like } from "three";

/**
 * How hard each link pulls, and toward what length (#116). A link either **holds** the layout (a
 * tree edge, a containment link, a link inside one Group) and pulls with the link force's full
 * strength, or it is a **cross-link** (calls, imports, references, a link between two Groups)
 * and pulls with a small share of it.
 *
 * Where the layout gives every node a target, a link's length comes from how far apart its two
 * targets sit: a tree link keeps that length, so it stiffens the tree instead of pulling it in,
 * and a cross-link asks for its ends only a little closer than that (`CROSS_LINK_LEAN`), so it
 * leans on the layout and never drags it apart. A link pulls in proportion to how far it is
 * stretched, and cross-links span the whole layout: at 0.15 toward the link force's short rest
 * length they pulled a quarter of the Graphify sample out of its subtree (measured, #116).
 *
 * Pure and main-thread: the shares and lengths are built once per layout and rule, parallel to
 * the layout's links, and ride the worker's runtime buffers (`WorkerRuntimeData.linkStrengths`,
 * `linkDistances`). The worker's link force reads them at creation, so a tick costs the same as
 * with one strength for every link.
 */

/** The share of the link force's strength a holding link pulls with. */
export const HOLDING_LINK_SHARE = 1;
/** The share a cross-link pulls with (owner, #116: "about 0.15"). */
export const CROSS_LINK_SHARE = 0.15;
/**
 * A cross-link asks for its ends this share of the distance their targets sit apart: a fifth
 * closer, a lean. At 0.8 the Graphify sample keeps 95% of its nodes inside their subtree in Tree
 * mode; at 0.6, 84%; toward the link force's own rest length, 73% (`treeModeSettle.test.ts`).
 */
export const CROSS_LINK_LEAN = 0.8;

/** Which links hold the layout, and the length each link keeps, as one rule. */
export interface LinkHolding {
  /** Names the rule and everything it reads: part of the worker's signature and the cache key. */
  key: string;
  /** Whether the link between these nodes, of this relation (null for none), holds the layout. */
  holds: (sourceId: string, targetId: string, relation: string | null) => boolean;
  /** The length a link keeps; null (or absent) keeps the link force's own distance. */
  restLengthOf?: (sourceId: string, targetId: string, holds: boolean) => number | null;
}

/** The layout's links as the simulation buffers hold them. */
export interface LinkWeightsLayout {
  nodeIds: readonly string[];
  /** Node index pairs, two per link. */
  links: Uint32Array;
  linkCount: number;
  /** Each link's relation, parallel to the links; absent reads as no relation. */
  linkRelations?: readonly (string | null)[];
}

export interface LinkWeights {
  key: string;
  /** Per link, the share of the link force's strength it pulls with. */
  strengths: Float32Array;
  /** Per link, its rest length, or 0 for the link force's own distance; null when no link sets one. */
  distances: Float32Array | null;
  /** How many links hold. */
  holding: number;
}

export const buildLinkWeights = (layout: LinkWeightsLayout, holding: LinkHolding): LinkWeights => {
  const { nodeIds, links, linkCount, linkRelations } = layout;
  const strengths = new Float32Array(linkCount);
  let distances: Float32Array | null = null;
  let held = 0;
  for (let i = 0; i < linkCount; i += 1) {
    const sourceId = nodeIds[links[i * 2]!]!;
    const targetId = nodeIds[links[i * 2 + 1]!]!;
    const holds = holding.holds(sourceId, targetId, linkRelations?.[i] ?? null);
    strengths[i] = holds ? HOLDING_LINK_SHARE : CROSS_LINK_SHARE;
    if (holds) held += 1;
    const rest = holding.restLengthOf?.(sourceId, targetId, holds);
    if (rest != null && Number.isFinite(rest) && rest > 0) {
      distances ??= new Float32Array(linkCount);
      distances[i] = rest;
    }
  }
  return { key: holding.key, strengths, distances, holding: held };
};

/**
 * Single-slot memo: the weights are rebuilt only when the layout (compared by identity) or the
 * rule's key changes, so re-applying the forces for a drag or a hide costs nothing here.
 */
export const createLinkWeightsCache = () => {
  let slot: { layout: object; weights: LinkWeights } | null = null;
  return {
    get: (layout: LinkWeightsLayout, holding: LinkHolding): LinkWeights => {
      if (slot?.layout !== layout || slot.weights.key !== holding.key) {
        slot = { layout, weights: buildLinkWeights(layout, holding) };
      }
      return slot.weights;
    },
  };
};

/**
 * The relations that mean containment, read from the key vocabulary: an imported Dataset's
 * Blueprint says which of its relations are containment (its other characters, dependency,
 * similarity and unknown, are cross-links); live data falls back to Graphify's names.
 */
export const containmentRelationsOf = (
  relations: readonly { relation: string; containment: boolean }[],
): ReadonlySet<string> => new Set(relations.filter((entry) => entry.containment).map((entry) => entry.relation));

/** The shortest length a link keeps, so two targets on one spot never ask for zero. */
const MIN_REST = 1;

/**
 * How far apart two nodes' targets sit, or null when either has none. In 2D the targets are
 * flattened onto the plane with unit normal `planeNormal`, so the flattened distance counts.
 */
const targetSpan = (
  targets: ReadonlyMap<string, Vector3Like>,
  sourceId: string,
  targetId: string,
  planeNormal: Vector3Like | null,
): number | null => {
  const a = targets.get(sourceId);
  const b = targets.get(targetId);
  if (!a || !b) return null;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  let squared = dx * dx + dy * dy + dz * dz;
  if (planeNormal) {
    const along = dx * planeNormal.x + dy * planeNormal.y + dz * planeNormal.z;
    squared -= along * along;
  }
  return Math.sqrt(Math.max(0, squared));
};

/** A cross-link's length: a lean toward its targets, never shorter than the link force's own. */
const leanLength = (span: number | null, minRest: number): number | null =>
  span === null ? null : Math.max(minRest, CROSS_LINK_LEAN * span, MIN_REST);

/**
 * Tree mode (#116 comment): the tree's own edges (a node and its parent in the hierarchy) and
 * every containment link hold, at the distance their targets sit apart, so physics holds the
 * tree and not only the anchor targets. Every other link leans on it as a cross-link.
 *
 * `minRest`: the link force's own rest length, the shortest a cross-link asks for.
 * `planeNormal`: set in 2D, where the targets are flattened onto that plane.
 */
export const treeLinkHolding = ({
  key,
  parentOf,
  targets,
  containment,
  minRest,
  planeNormal = null,
}: {
  key: string;
  /** Every node's parent in the hierarchy (an anchor or a node). */
  parentOf: ReadonlyMap<string, string>;
  /** Every node's tree target. */
  targets: ReadonlyMap<string, Vector3Like>;
  containment: ReadonlySet<string>;
  minRest: number;
  planeNormal?: Vector3Like | null;
}): LinkHolding => ({
  key,
  holds: (sourceId, targetId, relation) =>
    parentOf.get(targetId) === sourceId ||
    parentOf.get(sourceId) === targetId ||
    (relation !== null && containment.has(relation)),
  restLengthOf: (sourceId, targetId, holds) => {
    const span = targetSpan(targets, sourceId, targetId, planeNormal);
    if (!holds) return leanLength(span, minRest);
    return span === null ? null : Math.max(MIN_REST, span);
  },
});

/**
 * A layout by Groups (the Cluster preset, or Force with a Grouping arranging): a link inside one
 * Group holds at the link force's own length, so links still shape each Group; a link between
 * two Groups is a cross-link that leans toward the other Group without dragging its region into
 * it. Two nodes in no Group count as one Group.
 *
 * `targets`: where the layout pulls each node (its spot in its Group, or its Group's anchor);
 * without them a cross-link keeps the link force's own length.
 */
export const groupLinkHolding = ({
  key,
  groupOf,
  targets = null,
  minRest,
  planeNormal = null,
}: {
  key: string;
  /** A node's innermost Group; null for a node in none. */
  groupOf: (nodeId: string) => string | null;
  targets?: ReadonlyMap<string, Vector3Like> | null;
  minRest: number;
  planeNormal?: Vector3Like | null;
}): LinkHolding => ({
  key,
  holds: (sourceId, targetId) => groupOf(sourceId) === groupOf(targetId),
  restLengthOf: (sourceId, targetId, holds) =>
    holds || !targets ? null : leanLength(targetSpan(targets, sourceId, targetId, planeNormal), minRest),
});
