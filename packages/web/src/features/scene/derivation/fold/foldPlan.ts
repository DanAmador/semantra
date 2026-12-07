import { bestLinkedId, linkDegrees } from "../groupings/groupingMembership";

import type { FoldHierarchy } from "./foldHierarchy";


import type { GroupingFold } from "@/entities/query/model/grouping";

/**
 * The fold plan (ticket semantra/supernodes/040): which nodes a fold shows and the links it
 * draws between them. Pure and total: the same source graph, hierarchy, fold and set of nodes
 * other Queries hide always give the same plan, which `scene = f(sources, queries)` needs.
 *
 * A folded Group is its hub, the member the Group is named after (`bestLinked`): the same node,
 * the same id. Its other members hide. Their links are remapped to the shown nodes, and a pair of
 * shown nodes that a remapped link joins draws ONE fold link carrying a count. Fold links live
 * only in the projection (`projection/foldOverlay.ts`), never in the brain.
 *
 * Resolution, one function: a node's unit is found by walking its foldable Groups from the
 * coarsest down; the first Group that is in `shut`, or that is not in `open` and whose rung is at
 * most `layer`, is the node's unit (shown as that Group's hub); if none is, the node is its own
 * unit. So a `layer` of 0 folds nothing, a `layer` above the top folds to the top, an `open`
 * Group at another rung is harmless, a `shut` Group inside an `open` one folds (the finer gesture
 * holds), and an `open` Group inside a `shut` one does not show (the outer fold holds).
 */

export interface FoldSourceNode {
  id: string;
  label?: string | null;
}

export interface FoldSourceLink {
  /** The brain's edge key. */
  key: string;
  source: string;
  target: string;
  type?: string | null;
  weight?: number | null;
}

/** The brain's graph as the plan reads it. Callers keep one object per topology version. */
export interface FoldSource {
  nodes: readonly FoldSourceNode[];
  links: readonly FoldSourceLink[];
}

/** One folded Group: its hub and the nodes it holds. */
export interface FoldHub {
  hub: string;
  groupId: string;
  /** The Group's name, which the hub's label reads: the Scene's own, else "Around" its best-linked member. */
  label: string;
  rung: number;
  /** Nodes held, the hub included. Members other Queries hide are not held. */
  members: readonly string[];
}

/** A link between two shown nodes that stands for two or more source links. */
export interface FoldLinkPlan {
  /** `foldlink:<lo>|<hi>`, the two shown nodes' ids sorted. */
  id: string;
  source: string;
  target: string;
  type: "folded";
  fold: true;
  /** Source links merged, the direct ones included. */
  count: number;
  /** Source links along `source` to `target`; the larger direction is the link's own. */
  forward: number;
  /** Source links against it. */
  reverse: number;
  bidirectional: boolean;
  /** Their weights summed (1 each by default). */
  weight: number;
  /** Relation to count. */
  types: Readonly<Record<string, number>>;
  /** The source links merged, for the Inspector and the path look. */
  edgeKeys: readonly string[];
}

export interface FoldPlan {
  /** By hub node id. */
  hubs: ReadonlyMap<string, FoldHub>;
  /** A hidden member to its hub. */
  hubOf: ReadonlyMap<string, string>;
  links: readonly FoldLinkPlan[];
  /** Source links that join two shown nodes directly and are hidden because a fold link stands for them. */
  covered: readonly string[];
  /** Source links inside a folded Group: counted on nothing. */
  inside: number;
  /** The hubs and every node a fold link ends at: nodes the fold leaves linked to the rest. */
  linked: ReadonlySet<string>;
}

/** What other Queries hide, which the fold leaves out of its Groups and its counts. */
export interface FoldExclusions {
  /** Nodes some other Query hides: not hub candidates, not held, their links not counted. */
  nodes?: ReadonlySet<string>;
  /** Source links some other Query hides (a relation kind turned off, say): not counted. */
  links?: ReadonlySet<string>;
}

export const EMPTY_FOLD_PLAN: FoldPlan = Object.freeze({
  hubs: new Map<string, FoldHub>(),
  hubOf: new Map<string, string>(),
  links: [],
  covered: [],
  inside: 0,
  linked: new Set<string>(),
});

const FOLD_LINK_PREFIX = "foldlink:";

export const foldLinkId = (lo: string, hi: string): string => `${FOLD_LINK_PREFIX}${lo}|${hi}`;

/** Whether a link id is a fold link's: no brain edge key has this prefix. */
export const isFoldLinkId = (id: string): boolean => id.startsWith(FOLD_LINK_PREFIX);

const NO_IDS: ReadonlySet<string> = new Set();

const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Where in a node's chain of Groups (coarsest first) its fold unit is, or -1 when the node stands
 * for itself: the first Group that is in `shut`, or that is not in `open` and whose rung is at
 * most `layer`.
 */
export const foldUnitIndex = (
  hierarchy: FoldHierarchy,
  chain: readonly string[],
  layer: number,
  open: ReadonlySet<string>,
  shut: ReadonlySet<string>
): number => {
  for (let at = 0; at < chain.length; at += 1) {
    const id = chain[at]!;
    if (shut.has(id)) return at;
    if (!open.has(id) && hierarchy.rungOf(id) <= layer) return at;
  }
  return -1;
};

/** The Group a node folds into under a fold, or null when it stands for itself. */
const unitOf = (
  hierarchy: FoldHierarchy,
  nodeId: string,
  layer: number,
  open: ReadonlySet<string>,
  shut: ReadonlySet<string>
): string | null => {
  const chain = hierarchy.chainOf(nodeId);
  const at = foldUnitIndex(hierarchy, chain, layer, open, shut);
  return at === -1 ? null : chain[at]!;
};

interface Pair {
  lo: string;
  hi: string;
  keys: string[];
  direct: string[];
  loToHi: number;
  hiToLo: number;
  weight: number;
  types: Record<string, number>;
}

const computeFoldPlan = (
  source: FoldSource,
  hierarchy: FoldHierarchy,
  fold: GroupingFold | undefined,
  { nodes: excluded = NO_IDS, links: excludedLinks = NO_IDS }: FoldExclusions
): FoldPlan => {
  if (!fold || hierarchy.rungs === 0) return EMPTY_FOLD_PLAN;
  const layer = Math.max(0, Math.floor(fold.layer));
  const open = new Set(fold.open ?? []);
  const shut = new Set(fold.shut ?? []);
  if (layer === 0 && shut.size === 0) return EMPTY_FOLD_PLAN;

  const labelOf = new Map<string, string>();
  const known = new Set<string>();
  for (const node of source.nodes) {
    known.add(node.id);
    labelOf.set(node.id, node.label ?? node.id);
  }

  // Each folding Group's members: the nodes whose unit it is, less those other Queries hide.
  const held = new Map<string, string[]>();
  for (const node of source.nodes) {
    if (excluded.has(node.id)) continue;
    const unit = unitOf(hierarchy, node.id, layer, open, shut);
    if (unit === null) continue;
    const list = held.get(unit);
    if (list) list.push(node.id);
    else held.set(unit, [node.id]);
  }
  if (held.size === 0) return EMPTY_FOLD_PLAN;
  // Sorted, so the plan is the same whatever order the brain lists its nodes in.
  for (const members of held.values()) members.sort(byCode);

  const degree = linkDegrees(known, source.links);
  const hubs = new Map<string, FoldHub>();
  const hubOf = new Map<string, string>();
  for (const [groupId, members] of held) {
    // A Group left with one node by what other Queries hide has nothing to fold.
    if (members.length < 2) continue;
    const hub = bestLinkedId(members, degree, (id) => labelOf.get(id) ?? id);
    const label = hierarchy.labelOf(groupId) ?? `Around ${labelOf.get(hub) ?? hub}`;
    hubs.set(hub, { hub, groupId, label, rung: hierarchy.rungOf(groupId), members });
    for (const member of members) if (member !== hub) hubOf.set(member, hub);
  }
  if (hubs.size === 0) return EMPTY_FOLD_PLAN;

  // The node shown for a node: its hub, itself, or nothing when other Queries hide it.
  const shown = (id: string): string | null => (excluded.has(id) ? null : (hubOf.get(id) ?? id));

  const pairs = new Map<string, Pair>();
  let inside = 0;
  for (const link of source.links) {
    if (link.source === link.target || !known.has(link.source) || !known.has(link.target)) continue;
    if (excludedLinks.has(link.key)) continue;
    const a = shown(link.source);
    const b = shown(link.target);
    if (a === null || b === null) continue;
    if (a === b) {
      inside += 1;
      continue;
    }
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    // Only pairs a fold touches change: parallel links between two loose nodes stay as they are.
    if (!hubs.has(lo) && !hubs.has(hi)) continue;
    const pairKey = `${lo}|${hi}`;
    let pair = pairs.get(pairKey);
    if (!pair) {
      pair = { lo, hi, keys: [], direct: [], loToHi: 0, hiToLo: 0, weight: 0, types: {} };
      pairs.set(pairKey, pair);
    }
    pair.keys.push(link.key);
    // The link already joins these two nodes: nothing about it was remapped.
    if (a === link.source && b === link.target) pair.direct.push(link.key);
    if (a === lo) pair.loToHi += 1;
    else pair.hiToLo += 1;
    pair.weight += link.weight ?? 1;
    const relation = link.type ?? "";
    pair.types[relation] = (pair.types[relation] ?? 0) + 1;
  }

  const links: FoldLinkPlan[] = [];
  const covered: string[] = [];
  for (const pair of pairs.values()) {
    // One source link that already joins the pair keeps being that link: nothing is made.
    if (pair.keys.length === 1 && pair.direct.length === 1) continue;
    const loWins = pair.loToHi >= pair.hiToLo;
    links.push({
      id: foldLinkId(pair.lo, pair.hi),
      source: loWins ? pair.lo : pair.hi,
      target: loWins ? pair.hi : pair.lo,
      type: "folded",
      fold: true,
      count: pair.keys.length,
      forward: loWins ? pair.loToHi : pair.hiToLo,
      reverse: loWins ? pair.hiToLo : pair.loToHi,
      bidirectional: pair.loToHi > 0 && pair.hiToLo > 0,
      weight: pair.weight,
      types: pair.types,
      edgeKeys: pair.keys,
    });
    covered.push(...pair.direct);
  }
  links.sort((a, b) => byCode(a.id, b.id));
  const linked = new Set(hubs.keys());
  for (const link of links) {
    linked.add(link.source);
    linked.add(link.target);
  }
  return { hubs, hubOf, links, covered, inside, linked };
};

// The last plan, so a repeated call (every hover recomputes the derivation) costs a comparison.
let last:
  | {
      source: FoldSource;
      hierarchy: FoldHierarchy;
      fold: string;
      nodes: ReadonlySet<string>;
      links: ReadonlySet<string>;
      plan: FoldPlan;
    }
  | null = null;

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
};

const foldSignature = (fold: GroupingFold | undefined): string =>
  fold ? JSON.stringify([fold.layer, fold.open ?? [], fold.shut ?? []]) : "";

/**
 * The plan for a fold over a source graph. Memoised on the last call: the source graph, the
 * hierarchy and what other Queries hide are compared by identity (the sets by content), the fold
 * by value.
 */
export const foldPlan = (
  source: FoldSource,
  hierarchy: FoldHierarchy,
  fold: GroupingFold | undefined,
  excluded: FoldExclusions = {}
): FoldPlan => {
  const signature = foldSignature(fold);
  const nodes = excluded.nodes ?? NO_IDS;
  const links = excluded.links ?? NO_IDS;
  if (
    last &&
    last.source === source &&
    last.hierarchy === hierarchy &&
    last.fold === signature &&
    sameSet(last.nodes, nodes) &&
    sameSet(last.links, links)
  ) {
    return last.plan;
  }
  const plan = computeFoldPlan(source, hierarchy, fold, excluded);
  last = { source, hierarchy, fold: signature, nodes, links, plan };
  return plan;
};
