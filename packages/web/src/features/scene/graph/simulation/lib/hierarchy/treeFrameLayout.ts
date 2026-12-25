import type { Hierarchy, HierarchyConfig, HierarchyLinkInput, HierarchyNodeInput } from "./deriveHierarchy";
import { deriveHierarchy } from "./deriveHierarchy";
import { layoutTree, scaleTreeLayout, TREE_LAYOUT_GAP, type TreeLayout } from "./layoutTree";

import { resolveEndpointId } from "@/entities/brain/lib/forceGraph";
import { D3_FORCE_TYPES } from "@/features/scene/graph/simulation/domain/forceEngine/forceTypes";
import { nodeDotRadius } from "@/features/scene/graph/view/Graph/Nodes/nodeConstants";
import { computeDegreeScale, countScale, foldHubScale } from "@/features/scene/graph/view/Graph/Nodes/runtime/computeDegreeScale";

/**
 * Tree mode's bridge from the scene graph to the pure hierarchy + layout: scene-shaped nodes
 * and links in, the hierarchy and its layout out. The node targets feed the x/y/z forces
 * through the cluster-target channel; the subtree spheres stay here for group shells.
 */
export interface TreeFrameLayout {
  hierarchy: Hierarchy;
  layout: TreeLayout;
}

/**
 * The tree's two lengths that come from the force pipeline, so editing a force re-lays the tree
 * to match. A node's own room follows its dot (`treeNodeRoom`). A tree between 350 and 700 units
 * across at these lengths is opened up to 700 (`treeRoomFor`), so in that band a longer length
 * changes the tree's proportions and not its size; below and above it, its size as well.
 */
export interface TreeLayoutMeta {
  /** The least room any node keeps around its centre, from the collide force. */
  nodeRadius: number;
  /** Shortest parent-to-child distance at the tightest spacing, from the link force's rest length. */
  minEdge: number;
}

export const DEFAULT_TREE_LAYOUT_META: TreeLayoutMeta = Object.freeze({ nodeRadius: 9, minEdge: 30 });

/**
 * The radius the tree keeps clear for a node with `links` links, before the gap between
 * neighbours: the dot it draws (#207). The room around a node's centre is that plus half the gap,
 * and never less than the collide radius, which physics would push its neighbours out to anyway.
 * The gap also covers a dot at its most boosted: two dots of radius a and b sit a + b + 12 apart,
 * and boosted they reach 1.6 (a + b), which is less while a + b is under 20 (the largest is 6.75).
 *
 * Before, every node got the collide radius of 14 plus half the gap: room for the spheres nodes
 * drew as until #128 (radius 11 to 24). The dots have been 3 to 7 since, and the sample's tree,
 * framed whole, showed them 2 to 4 px wide.
 */
export const treeNodeRoom = (links: number, meta: TreeLayoutMeta, scale = 1): number =>
  Math.max(nodeDotRadius(links) * scale, meta.nodeRadius - TREE_LAYOUT_GAP / 2);

/**
 * How far across a tree can be and still show its dots at a readable size when framed whole: a
 * window 800 px tall shows a tree of this span with its larger dots about 9 px wide.
 */
export const TREE_READABLE_SPAN = 700;
/** The most room a small tree is given: twice the tightest spacing, about what every tree had before #207. */
export const TREE_MAX_ROOM = 2;

/**
 * How much room a tree gets, as a multiple of the tightest spacing its dots allow (#207): a tree
 * that is `tightSpan` across at that spacing is opened up until it fills the readable span, at
 * most `TREE_MAX_ROOM` times. So a small tree keeps its Groups well apart, and a large one closes
 * up, down to what its dots need, instead of shrinking its dots on screen.
 */
export const treeRoomFor = (tightSpan: number): number =>
  tightSpan > 0 ? Math.min(TREE_MAX_ROOM, Math.max(1, TREE_READABLE_SPAN / tightSpan)) : TREE_MAX_ROOM;

/** The longest side of the box around the node targets. */
const spanOf = (layout: TreeLayout): number => {
  if (layout.targets.size === 0) return 0;
  const low = { x: Infinity, y: Infinity, z: Infinity };
  const high = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const target of layout.targets.values()) {
    low.x = Math.min(low.x, target.x);
    low.y = Math.min(low.y, target.y);
    low.z = Math.min(low.z, target.z);
    high.x = Math.max(high.x, target.x);
    high.y = Math.max(high.y, target.y);
    high.z = Math.max(high.z, target.z);
  }
  return Math.max(high.x - low.x, high.y - low.y, high.z - low.z);
};

const positiveNumber = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;

export const getTreeLayoutMetaFromSpecs = (
  specs: readonly { type: string; params?: unknown }[],
): TreeLayoutMeta => {
  const paramsOf = (type: string) =>
    specs.find((spec) => spec.type === type)?.params as Record<string, unknown> | undefined;
  return {
    nodeRadius:
      positiveNumber(paramsOf(D3_FORCE_TYPES.COLLIDE)?.radiusBase) ?? DEFAULT_TREE_LAYOUT_META.nodeRadius,
    minEdge: positiveNumber(paramsOf(D3_FORCE_TYPES.LINK)?.distance) ?? DEFAULT_TREE_LAYOUT_META.minEdge,
  };
};

type Endpoint = Parameters<typeof resolveEndpointId>[0];

export interface TreeGraphLink {
  source: Endpoint;
  target: Endpoint;
  type?: string | null;
}

export const buildTreeFrameLayout = ({
  nodes,
  links,
  meta,
  config,
}: {
  /** Scene nodes: their `id`, `label` and `properties` are read. */
  nodes: readonly HierarchyNodeInput[];
  links: readonly TreeGraphLink[];
  meta: TreeLayoutMeta;
  /**
   * What the hierarchy comes from: the Arrange Grouping's keys (`arrangeLayout.ts`, #124), else
   * what the Blueprint suggests (`sceneHierarchyConfig`, #119); `treeHierarchyConfigFor` picks.
   */
  config: HierarchyConfig;
}): TreeFrameLayout => {
  const hierarchyLinks: HierarchyLinkInput[] = [];
  // Each node's links, counted from the scene's own: a dot's size follows them, and the tree's
  // cache key covers them, so the same scene always gives the same tree.
  const linkCount = new Map<string, number>();
  for (const link of links) {
    const source = resolveEndpointId(link.source);
    const target = resolveEndpointId(link.target);
    if (source === undefined || target === undefined) continue;
    hierarchyLinks.push({ source, target, type: link.type ?? null });
    linkCount.set(source, (linkCount.get(source) ?? 0) + 1);
    linkCount.set(target, (linkCount.get(target) ?? 0) + 1);
  }
  // A collapsed node draws as large as the links it stands for (`writeNodeInstance`).
  const hubScale = new Map<string, number>();
  for (const node of nodes) {
    const folded = node as { isCollapsed?: boolean; frozenVisualEdgeCount?: number; foldMemberCount?: number };
    if (folded.isCollapsed === true && folded.frozenVisualEdgeCount! > 0) {
      linkCount.set(node.id, Math.max(linkCount.get(node.id) ?? 0, folded.frozenVisualEdgeCount!));
    }
    // The hub of a folded Group draws larger by the members it holds (`foldHubScale`).
    if (folded.foldMemberCount! > 1) hubScale.set(node.id, foldHubScale(folded.foldMemberCount));
    // A node sized by a count keeps that room instead, whatever it links to (#276).
    const counted = countScale(node);
    if (counted !== undefined) hubScale.set(node.id, counted / computeDegreeScale(Math.max(1, linkCount.get(node.id) ?? 0)));
  }
  const hierarchy = deriveHierarchy(nodes, hierarchyLinks, config);
  const layout = layoutTree(hierarchy, (nodeId) => treeNodeRoom(linkCount.get(nodeId) ?? 0, meta, hubScale.get(nodeId) ?? 1), {
    gap: TREE_LAYOUT_GAP,
    minEdge: meta.minEdge,
  });
  const room = treeRoomFor(spanOf(layout));
  if (room > 1) scaleTreeLayout(layout, room);
  return { hierarchy, layout };
};

/**
 * Single-slot memo: the tree is rebuilt only when the scene (`owner`, compared by identity),
 * its topology key or the meta changes.
 */
export const createTreeFrameLayoutCache = () => {
  let slot: { owner: object; key: string; value: TreeFrameLayout } | null = null;
  return {
    get: (
      owner: object,
      topologyKey: string,
      meta: TreeLayoutMeta,
      build: () => TreeFrameLayout,
    ): TreeFrameLayout => {
      const key = `${topologyKey}|${meta.nodeRadius}|${meta.minEdge}`;
      if (slot?.owner !== owner || slot.key !== key) slot = { owner, key, value: build() };
      return slot.value;
    },
  };
};
