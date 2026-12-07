import { isEntityCollapsed } from "@semantra/core";

import type {
  BrainNodeAttributes,
  GraphologyBrain,
} from "@/entities/brain/model/graphologyBrain";
import { isConnectorNodeExpansionLoaded } from "@/entities/query/lib/connectorRuntime";
import type { NodeFold } from "@/entities/query/model/connector";
import {
  all,
  byEdgeId,
  byId,
  derive,
  filter,
} from "@/entities/query/model/derivedQuery";
import { slugifyHandle } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { startSemanticExpansionFan } from "@/features/interaction/lib/semanticExpansionFan";
import { upsertTransientSystemQuery } from "@/features/interaction/lib/upsertTransientSystemQuery";
import { enqueueLocalizedTug } from "@/features/scene/derivation/attractTugLowering";
import { now, schedule } from "@/shared/lib/deterministicClock";
import { useSimulationConfigStore } from "@/shared/store";

/** Collapse / expand a node's neighborhood via transient DSL queries: degree-1 leaves and their primary edges are query-hidden, recorded in the payload for the inverse expand query. */
const collapseQueryId = (nodeId: string) => `collapse-hide:${nodeId}`;
const expandQueryId = (nodeId: string) => `collapse-expand:${nodeId}`;
/** A connector's fold (067) has its own hide, so it can be dropped with the graph it folds. */
const foldQueryId = (nodeId: string) => `collapse-fold:${nodeId}`;
export const COLLAPSE_TUG_DURATION_MS = 260;
const EXPAND_TUG_DURATION_MS = 320;
/** A fold bigger than this hides and shows without a tug: thousands of nodes pulled at once is no motion anyone reads. */
const FOLD_TUG_MAX_NODES = 300;

interface CollapsePayload {
  parentId: string;
  nodeIds: string[];
  edgeKeys: string[];
  collapseQueryId: string;
  expandQueryId: string;
  frozenVisualEdgeCount?: number;
  fold?: true;
}

/** Immediate neighbors whose only graph connection is to `nodeId`. */
const leafNeighborPayload = (
  brain: GraphologyBrain,
  nodeId: string
): Pick<CollapsePayload, "nodeIds" | "edgeKeys"> => {
  const degree = new Map<string, number>();
  const primaryEdgeByNeighbor = new Map<string, string>();
  brain.graph.forEachEdge((edgeKey, _attrs, source, target) => {
    degree.set(source, (degree.get(source) ?? 0) + 1);
    degree.set(target, (degree.get(target) ?? 0) + 1);
    if (source === nodeId) primaryEdgeByNeighbor.set(target, String(edgeKey));
    else if (target === nodeId) primaryEdgeByNeighbor.set(source, String(edgeKey));
  });

  const nodeIds: string[] = [];
  const edgeKeys: string[] = [];
  for (const [neighborId, edgeKey] of primaryEdgeByNeighbor) {
    if ((degree.get(neighborId) ?? 0) === 1) {
      nodeIds.push(neighborId);
      edgeKeys.push(edgeKey);
    }
  }
  return { nodeIds, edgeKeys };
};

/** How many neighbours collapsing the node would fold away: those linked to nothing else. */
export const collapsibleLeafCount = (brain: GraphologyBrain, nodeId: string): number =>
  brain.graph.hasNode(nodeId) ? leafNeighborPayload(brain, nodeId).nodeIds.length : 0;

export const isNodeCollapsed = (brain: GraphologyBrain, nodeId: string): boolean => {
  const graph = brain.graph;
  if (!graph.hasNode(nodeId)) return false;
  return isEntityCollapsed(graph.getNodeAttributes(nodeId));
};

/**
 * Collapse a node. With a `fold` (a connector's, `nodeExpand.foldOf`: an opened file's whole graph,
 * 067) its `members` source is the hide, so no node or link is stamped and no edge is walked, and
 * the tug is skipped above {@link FOLD_TUG_MAX_NODES}.
 */
export const collapseNode = (brain: GraphologyBrain, nodeId: string, fold?: NodeFold): void => {
  const graph = brain.graph;
  if (!graph.hasNode(nodeId)) return;
  if (fold) {
    collapseFold(brain, nodeId, fold);
    return;
  }

  const payloadBase = leafNeighborPayload(brain, nodeId);
  const frozenVisualEdgeCount =
    (graph.getNodeAttribute(nodeId, "frozenVisualEdgeCount") as number | undefined) ??
    (graph.getNodeAttribute(nodeId, "edgeCount") as number | undefined) ??
    graph.edges(nodeId).length;
  const payload: CollapsePayload = {
    parentId: nodeId,
    ...payloadBase,
    collapseQueryId: collapseQueryId(nodeId),
    expandQueryId: expandQueryId(nodeId),
    frozenVisualEdgeCount,
  };

  brain.updateNodeAttributes(nodeId, {
    isCollapsed: true,
    frozenVisualEdgeCount,
    collapsePayload: payload,
  });
  for (const leafId of payload.nodeIds) {
    if (graph.hasNode(leafId)) {
      brain.updateNodeAttributes(leafId, {
        collapseParentId: nodeId,
      });
    }
  }
  for (const edgeKey of payload.edgeKeys) {
    if (graph.hasEdge(edgeKey)) {
      brain.updateEdgeAttributes(edgeKey, {
        collapseParentId: nodeId,
      });
    }
  }

  upsertTransientSystemQuery({
    id: payload.collapseQueryId,
    slugBase: `collapse_hide_${slugifyHandle(nodeId)}`,
    label: "Collapsed neighbors",
    action: "hide",
    target: "both",
    enabled: false,
    source: {
      kind: "or",
      sources: [
        derive(all(), [filter("collapseParentId", "=", nodeId)]),
        byEdgeId(payload.edgeKeys),
      ],
    },
  });
  useNamedQueryStore.getState().setEnabled(payload.expandQueryId, false);

  if (payload.nodeIds.length > 0) {
    const startedAt = now();
    enqueueLocalizedTug({
      id: `collapse:${nodeId}:${startedAt}`,
      targetNodeId: nodeId,
      nodeIds: payload.nodeIds,
      direction: "in",
      durationMs: COLLAPSE_TUG_DURATION_MS,
      startedAt,
      strength01: 0.78,
      damping01: 0.62,
      radius01: 0,
    });
    schedule(() => {
      if (isNodeCollapsed(brain, nodeId)) {
        useNamedQueryStore.getState().setEnabled(payload.collapseQueryId, true);
      }
    }, COLLAPSE_TUG_DURATION_MS);
  }
};

/** Undo a collapse. A fold's hide is lifted whether or not its graph is in the Scene, so Expand that brings it back shows it. */
export const expandNode = (brain: GraphologyBrain, nodeId: string, fold?: NodeFold): void => {
  const graph = brain.graph;
  if (!graph.hasNode(nodeId)) return;
  const folded = graph.getNodeAttribute(nodeId, "collapsePayload") as CollapsePayload | undefined;
  if (folded?.fold) {
    expandFold(brain, nodeId, folded, fold);
    return;
  }
  if (!isConnectorNodeExpansionLoaded(brain, nodeId)) return;

  const payload = folded ?? {
    parentId: nodeId,
    nodeIds: [],
    edgeKeys: [],
    collapseQueryId: collapseQueryId(nodeId),
    expandQueryId: expandQueryId(nodeId),
  };

  upsertTransientSystemQuery({
    id: payload.expandQueryId,
    slugBase: `expand_hidden_${slugifyHandle(nodeId)}`,
    label: "Expanded hidden leaves",
    action: "expand",
    target: "both",
    enabled: payload.nodeIds.length > 0 || payload.edgeKeys.length > 0,
    source: {
      kind: "or",
      sources: [
        derive(all(), [filter("collapseParentId", "=", nodeId)]),
        byId(payload.nodeIds),
        byEdgeId(payload.edgeKeys),
      ],
    },
  });

  if (payload.nodeIds.length > 0) {
    if (useSimulationConfigStore.getState().semanticExpansionEnabled) {
      startSemanticExpansionFan({
        brain,
        parentId: nodeId,
        newNodeIds: new Set(payload.nodeIds),
        expansionQueryId: payload.expandQueryId,
      });
    } else {
      const startedAt = now();
      enqueueLocalizedTug({
        id: `expand:${nodeId}:${startedAt}`,
        targetNodeId: nodeId,
        nodeIds: payload.nodeIds,
        direction: "out",
        durationMs: EXPAND_TUG_DURATION_MS,
        startedAt,
        strength01: 0.72,
        damping01: 0.55,
        radius01: 0.35,
      });
    }
  }

  for (const leafId of payload.nodeIds) {
    if (graph.hasNode(leafId)) {
      brain.updateNodeAttributes(leafId, {
        collapseParentId: undefined,
        // Clear legacy position stamps: position authority is the simulation layout, never brain attributes.
        x: undefined,
        y: undefined,
        z: undefined,
      } as Partial<BrainNodeAttributes>);
    }
  }
  for (const edgeKey of payload.edgeKeys) {
    if (graph.hasEdge(edgeKey)) {
      brain.updateEdgeAttributes(edgeKey, {
        collapseParentId: undefined,
      });
    }
  }

  brain.updateNodeAttributes(nodeId, {
    isCollapsed: false,
    frozenVisualEdgeCount: undefined,
    collapsePayload: undefined,
  });
};

/**
 * The fold's tug, in or out, of the nodes it names that the Scene shows: a node a Grouping's fold
 * keeps behind its hub (`foldedInto`) is left out, or the tug's `attract` would show it while it runs.
 * For the same reason there is no tug toward a node that is itself folded behind a hub.
 */
const foldTug = (brain: GraphologyBrain, nodeId: string, fold: NodeFold | undefined, direction: "in" | "out"): boolean => {
  if (!fold || fold.nodeIds.length === 0 || fold.nodeIds.length > FOLD_TUG_MAX_NODES) return false;
  const graph = brain.graph;
  if (graph.getNodeAttribute(nodeId, "foldedInto")) return false;
  const nodeIds = fold.nodeIds.filter((id) => graph.hasNode(id) && !graph.getNodeAttribute(id, "foldedInto"));
  if (nodeIds.length === 0) return false;
  const startedAt = now();
  enqueueLocalizedTug({
    id: `${direction === "in" ? "collapse" : "expand"}:${nodeId}:${startedAt}`,
    targetNodeId: nodeId,
    nodeIds,
    direction,
    durationMs: direction === "in" ? COLLAPSE_TUG_DURATION_MS : EXPAND_TUG_DURATION_MS,
    startedAt,
    ...(direction === "in"
      ? { strength01: 0.78, damping01: 0.62, radius01: 0 }
      : { strength01: 0.72, damping01: 0.55, radius01: 0.35 }),
  });
  return true;
};

/** The fold's collapse: one hide Query on `members`, on after the tug, or at once when there is none. */
const collapseFold = (brain: GraphologyBrain, nodeId: string, fold: NodeFold): void => {
  const graph = brain.graph;
  const frozenVisualEdgeCount =
    (graph.getNodeAttribute(nodeId, "frozenVisualEdgeCount") as number | undefined) ??
    (graph.getNodeAttribute(nodeId, "edgeCount") as number | undefined) ??
    graph.edges(nodeId).length;
  const payload: CollapsePayload = {
    parentId: nodeId,
    nodeIds: [],
    edgeKeys: [],
    collapseQueryId: foldQueryId(nodeId),
    expandQueryId: expandQueryId(nodeId),
    frozenVisualEdgeCount,
    fold: true,
  };
  brain.updateNodeAttributes(nodeId, { isCollapsed: true, frozenVisualEdgeCount, collapsePayload: payload });

  const tugged = foldTug(brain, nodeId, fold, "in");
  upsertTransientSystemQuery({
    id: payload.collapseQueryId,
    slugBase: `collapse_fold_${slugifyHandle(nodeId)}`,
    label: "Collapsed branch",
    action: "hide",
    target: "both",
    enabled: !tugged,
    source: fold.members,
  });
  useNamedQueryStore.getState().setEnabled(payload.expandQueryId, false);
  if (tugged) {
    // A running tug shows what it pulls (its `attract` wins over the hide) up to its last ms, and
    // nothing derives again when it ends: the hide comes on just after it.
    schedule(() => {
      if (isNodeCollapsed(brain, nodeId)) {
        useNamedQueryStore.getState().setEnabled(payload.collapseQueryId, true);
      }
    }, COLLAPSE_TUG_DURATION_MS + 1);
  }
};

/**
 * The fold's expand: its hide goes off. Not an expand Query over it: another fold (the Grouping's,
 * `system:fold-hide`) counts what other Queries hide, and a hide left on would keep it from folding
 * these nodes again.
 */
const expandFold = (brain: GraphologyBrain, nodeId: string, payload: CollapsePayload, fold?: NodeFold): void => {
  // The hide goes first: the derivation it sets off marks what a Grouping's fold keeps folded, which the tug leaves out.
  useNamedQueryStore.getState().setEnabled(payload.collapseQueryId, false);
  foldTug(brain, nodeId, fold, "out");
  brain.updateNodeAttributes(nodeId, {
    isCollapsed: false,
    frozenVisualEdgeCount: undefined,
    collapsePayload: undefined,
  });
};

/**
 * Drops a connector's fold of the node (067) when the graph it folds leaves the session: its hide
 * Query goes, and so do the node's collapse marks when the node is still here. A hide left behind
 * would hide that graph again the next time it is opened, the node no longer knowing it was folded.
 */
export const dropFold = (brain: GraphologyBrain, nodeId: string): void => {
  const store = useNamedQueryStore.getState();
  const hide = store.queries.find((query) => query.id === foldQueryId(nodeId));
  if (isNodeFolded(brain, nodeId)) {
    brain.updateNodeAttributes(nodeId, { isCollapsed: false, frozenVisualEdgeCount: undefined, collapsePayload: undefined });
  }
  if (hide) store.removeByHandle(hide.handle);
};

/** Whether the node is folded by a connector's fold (067), which Expand on a node that left the Scene lifts first. */
export const isNodeFolded = (brain: GraphologyBrain, nodeId: string): boolean =>
  brain.graph.hasNode(nodeId) &&
  Boolean((brain.graph.getNodeAttribute(nodeId, "collapsePayload") as CollapsePayload | undefined)?.fold);

export const toggleNodeCollapse = (brain: GraphologyBrain, nodeId: string): void => {
  if (isNodeCollapsed(brain, nodeId)) expandNode(brain, nodeId);
  else collapseNode(brain, nodeId);
};

/** Every still-expanded "hub": degree >= 2, not already collapsed, carries a degree-1 leaf. Sorted, pure. */
export const findCollapsibleHubIds = (brain: GraphologyBrain): string[] => {
  const graph = brain.graph;
  const degree = (nodeId: string) => graph.edges(nodeId).length;
  const hubs: string[] = [];
  graph.forEachNode((nodeId) => {
    if (degree(nodeId) < 2) return;
    if (isNodeCollapsed(brain, nodeId)) return;
    // Skip hubs expandNode couldn't restore (unloaded remote expansion), or a bulk collapse strands them.
    if (!isConnectorNodeExpansionLoaded(brain, nodeId)) return;
    const hasLeaf = graph
      .neighbors(nodeId)
      .some((neighborId) => degree(neighborId) === 1);
    if (hasLeaf) hubs.push(nodeId);
  });
  return hubs.sort();
};

/** Fully disconnected nodes (zero incident edges), the "orphan" dots left after expansion. Sorted; pure. */
export const findIsolatedNodeIds = (brain: GraphologyBrain): string[] => {
  const graph = brain.graph;
  const isolated: string[] = [];
  graph.forEachNode((nodeId) => {
    if (graph.edges(nodeId).length === 0) isolated.push(nodeId);
  });
  return isolated.sort();
};

/** Stable id for the single transient query that hides pruned orphan nodes. */
export const ISOLATED_PRUNE_QUERY_ID = "collapse-graph-isolated";

/** Hide (or un-hide, if empty) the disconnected orphan nodes via one reusable stable-id query, so re-running replaces the set idempotently. */
const applyIsolatedPrune = (isolatedIds: readonly string[]): void => {
  const store = useNamedQueryStore.getState();
  const existing = store.queries.find((q) => q.id === ISOLATED_PRUNE_QUERY_ID);

  if (isolatedIds.length === 0) {
    if (existing) store.setEnabled(ISOLATED_PRUNE_QUERY_ID, false);
    return;
  }

  upsertTransientSystemQuery({
    id: ISOLATED_PRUNE_QUERY_ID,
    slugBase: "collapse_graph_isolated",
    label: "Pruned disconnected nodes",
    action: "hide",
    target: "nodes",
    enabled: true,
    source: byId([...isolatedIds]),
  });
};

export interface CollapseGraphResult {
  /** Hubs whose degree-1 leaves were collapsed (hidden). */
  collapsedHubs: string[];
  /** Fully-disconnected nodes hidden by the orphan prune. */
  prunedIsolatedNodes: string[];
}

/** Collapse the whole graph in one pass: collapse every hub with degree-1 leaves, then hide fully-disconnected orphans. Both prunes are query-witnessed and reversible. */
export const collapseAllExpandedNodes = (
  brain: GraphologyBrain
): CollapseGraphResult => {
  const collapsedHubs = findCollapsibleHubIds(brain);
  for (const hubId of collapsedHubs) collapseNode(brain, hubId);

  const prunedIsolatedNodes = findIsolatedNodeIds(brain);
  applyIsolatedPrune(prunedIsolatedNodes);

  return { collapsedHubs, prunedIsolatedNodes };
};
