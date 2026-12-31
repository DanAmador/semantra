/**
 * What the label budget (`labelBudget.ts`, #112) ranks and pins, read from the Scene as it
 * stands. Read-only: nothing here paints an attribute or writes a store (AGENTS.md rule 4, the
 * derivation is the only painter); `labelStore` keeps every label the Queries asked for.
 */

import { resolveEndpointId } from "@/entities/brain/lib/forceGraph";
import type {
  BrainLinkAttributes,
  BrainNodeAttributes,
  GraphologyBrain,
} from "@/entities/brain/model/graphologyBrain";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { effectiveLabelsEnabled } from "@/entities/query/model/queryLabelVisibility";
import { isLayerQuery } from "@/entities/query/model/queryLayer";
import { isRankedLabelQuery } from "@/entities/query/model/rankedLabels";
import type { Query } from "@/entities/query/model/unifiedQuery";
import { graphFactsFor } from "@/features/graph-facts/graphFacts";
import { ROLE_FACT, ROLES, type Role } from "@/features/graph-facts/role";
import { resolveProducerTargets } from "@/features/scene/derivation/resolveProducerTargets";
import { getTransientQueries, SYSTEM_FOLD_HUB_LABEL_QUERY_ID, SYSTEM_HOST_LINKS_LABEL_QUERY_ID } from "@/features/scene/derivation/systemQueries";
import { getCurrentTreeFrameLayout } from "@/features/scene/graph/simulation/hooks/collectForceFrameInputs";
import {
  currentArrangeLayout,
  treeHierarchyConfigFor,
} from "@/features/scene/graph/simulation/lib/hierarchy/arrangeLayout";
import {
  deriveHierarchy,
  type HierarchyConfig,
  type HierarchyLinkInput,
} from "@/features/scene/graph/simulation/lib/hierarchy/deriveHierarchy";
import type { TreeFrameLayout } from "@/features/scene/graph/simulation/lib/hierarchy/treeFrameLayout";
import { useHostShownStore } from "@/shared/store/hostShownStore";
import type { GraphProjection } from "@/shared/types/graphData";

type SceneProjection = GraphProjection<BrainNodeAttributes, BrainLinkAttributes>;

/**
 * Labels that always show, outside the budget:
 * - what a system label query asks for (`systemQueries.ts`): the hovered node, the selection,
 *   a hovered link's ends;
 * - what a layer labels while its labels are on (`queryLayer.ts`): a path Query's route, a
 *   selection layer;
 * - the numbered names of an Ask answer's list (`rankedLabels.ts`): a missing one leaves a line of
 *   the answer with no dot.
 * The budget ranks the rest, the labels of the queries that bring or arrange content: a lookup,
 * a match, a load or an expand labelled with T, `label all`.
 *
 * A source asking for more than `MAX_PINNED_PER_SOURCE` labels is ranked too, not pinned: pinned
 * labels skip the overlap test, so a selected Group of 351 nodes drew 351 labels on top of each
 * other, a white mass nobody could read. Ranked, its best-placed labels show and none overlap.
 *
 * A folded Group's hub label (`system:fold-hub-label`) is never pinned, however few hubs there are:
 * it is ranked, so it keeps off the Group names and off the other hubs' labels (scene-ux 091).
 */
export const MAX_PINNED_PER_SOURCE = 12;

/** In the plugin's pane, one note and its links up to this many notes in all names every one. */
const NAME_ALL_UP_TO = 15;

export const pinnedLabelNodeIds = (brain: GraphologyBrain, queries: readonly NamedQuery[]): Set<string> => {
  const pinned = new Set<string>();
  const pin = (query: Query) => {
    const targets = resolveProducerTargets(brain, query);
    const most = query.id === SYSTEM_HOST_LINKS_LABEL_QUERY_ID ? NAME_ALL_UP_TO - 1 : MAX_PINNED_PER_SOURCE;
    if (!targets || targets.nodes.size > most) return;
    for (const id of targets.nodes) pinned.add(id);
  };
  for (const { query, binding } of getTransientQueries(brain)) {
    if (binding.action === "label" && query.id !== SYSTEM_FOLD_HUB_LABEL_QUERY_ID) pin(query);
  }
  for (const query of queries) {
    if (query.enabled === false || !(isLayerQuery(query) || isRankedLabelQuery(query))) continue;
    // Labelled the two ways the derivation reads: the T flag, or a `label` action of its own.
    if (query.labelsEnabled !== true && query.action !== "label") continue;
    if (!effectiveLabelsEnabled(query.id, queries)) continue;
    pin(query);
  }
  return pinned;
};

/**
 * A node's links: the `edgeCount` the Scene keeps (its active links, what the query language's
 * `degree` reads), else every link it has; 0 for a node the brain no longer holds. The hub of a
 * folded Group counts the members it holds as well (ticket semantra/supernodes/045), so with more
 * hub labels than the budget has room for, the Groups that hold the most are named first.
 */
export const nodeDegree = (brain: GraphologyBrain, nodeId: string): number => {
  if (!brain.graph.hasNode(nodeId)) return 0;
  const edgeCount: unknown = brain.graph.getNodeAttribute(nodeId, "edgeCount");
  const links = typeof edgeCount === "number" ? edgeCount : brain.graph.edges(nodeId).length;
  const held: unknown = brain.graph.getNodeAttribute(nodeId, "foldMemberCount");
  return typeof held === "number" ? links + held : links;
};

/**
 * A node's role as a level, Hub 5 down to Unlinked 1 (semantra/obsidian-demo/149), read from the
 * Graph facts, which work roles out once per topology version. Null for a node with no role and
 * for a folded Group's hub: its label names the Group, so no zoom holds it back. Null for
 * every node beside one note and its links in the plugin's pane: the most linked are named at any zoom.
 */
export const nodeRoleLevel = (brain: GraphologyBrain, nodeId: string): number | null => {
  if (useHostShownStore.getState().subject !== null) return null;
  if (brain.graph.hasNode(nodeId) && typeof brain.graph.getNodeAttribute(nodeId, "foldMemberCount") === "number") return null;
  const index = ROLES.indexOf(graphFactsFor(brain).valuesOf(ROLE_FACT.name).get(nodeId) as Role);
  return index < 0 ? null : ROLES.length - index;
};

/** A config that places nodes by something: without one there is no Hierarchy to rank by. */
const declaresHierarchy = (config: HierarchyConfig): boolean =>
  config.pathField !== undefined ||
  (config.containmentRelations?.length ?? 0) > 0 ||
  config.categoryField !== undefined ||
  (config.groupPaths?.size ?? 0) > 0;

export interface LabelDepthDeps {
  /** Tree mode's hierarchy and layout, while the layout draws one. */
  treeLayout: () => TreeFrameLayout | null;
  /** The Hierarchy the Scene declares, and a key that changes when it does. */
  declared: (brain: GraphologyBrain) => { key: string; config: HierarchyConfig };
}

const sceneDepthDeps: LabelDepthDeps = {
  treeLayout: getCurrentTreeFrameLayout,
  // The config Tree mode builds its tree from: the Arrange Grouping's keys, else the Blueprint's.
  declared: (brain) => {
    const arrange = currentArrangeLayout(brain);
    return { key: arrange?.key ?? "", config: treeHierarchyConfigFor(arrange, brain) };
  },
};

/**
 * Each node's Hierarchy depth, or null when the Scene has no Hierarchy. In Tree mode it is the
 * tree the layout draws; otherwise the same Hierarchy, derived from the config Tree mode would
 * use (a path field, a containment relation, the Arrange Grouping), once per topology change.
 */
export const createLabelDepthSource = (deps: LabelDepthDeps = sceneDepthDeps) => {
  let slot: { brain: GraphologyBrain; key: string; depths: ReadonlyMap<string, number> | null } | null = null;
  return (projection: SceneProjection, brain: GraphologyBrain): ReadonlyMap<string, number> | null => {
    const tree = deps.treeLayout();
    if (tree) return tree.hierarchy.depthOf;
    const declared = deps.declared(brain);
    const key = `${projection.structureVersion}:${projection.topologyVersion}:${projection.nodes.length}:${projection.links.length}|${declared.key}`;
    if (slot?.brain === brain && slot.key === key) return slot.depths;
    let depths: ReadonlyMap<string, number> | null = null;
    if (declaresHierarchy(declared.config)) {
      const links: HierarchyLinkInput[] = [];
      for (const link of projection.links) {
        const source = resolveEndpointId(link.source);
        const target = resolveEndpointId(link.target);
        if (source !== undefined && target !== undefined) links.push({ source, target, type: link.type ?? null });
      }
      depths = deriveHierarchy(projection.nodes, links, declared.config).depthOf;
    }
    slot = { brain, key, depths };
    return depths;
  };
};
