import { upsertTransientSystemQuery } from "./upsertTransientSystemQuery";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { byEdgeId, byId, type Source } from "@/entities/query/model/derivedQuery";
import { slugifyHandle, type NamedQuery } from "@/entities/query/model/namedQuery";
import type { QueryProjection } from "@/entities/query/model/queryProjection";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { evaluateTraversal } from "@/features/scene/derivation/evaluateTraversal";

/** Legacy bulk cleanup id, disabled when per-anchor cleanup is minted. */
export const GRAPH_CLEANUP_QUERY_ID = "cleanup-graph";
const GRAPH_CLEANUP_ANCHOR_PREFIX = "cleanup-graph:anchor:";
export const GRAPH_CLEANUP_ISOLATES_QUERY_ID = "cleanup-graph:isolates";
/** A real hub is retained as backbone, even when connected to the root by one bridge. */
const RETAINED_HUB_MIN_DEGREE = 3;

interface VisibleRelationship {
  nodes: readonly [string, string];
  edgeKeys: string[];
}

export interface CleanableBranch {
  anchorId: string;
  nodeIds: string[];
  edgeKeys: string[];
}

export interface GraphCleanupAnalysis {
  branches: CleanableBranch[];
  isolatedNodeIds: string[];
  nodeIds: string[];
  edgeKeys: string[];
}

export interface CollapsedCleanupAnchorSummary {
  anchorId: string;
  branchCount: number;
  nodeCount: number;
}

export const cleanupQueryIdForAnchor = (anchorId: string): string =>
  `${GRAPH_CLEANUP_ANCHOR_PREFIX}${encodeURIComponent(anchorId)}`;

const cleanupAnchorIdFromQueryId = (id: string): string | null => {
  if (!id.startsWith(GRAPH_CLEANUP_ANCHOR_PREFIX)) return null;
  try {
    return decodeURIComponent(id.slice(GRAPH_CLEANUP_ANCHOR_PREFIX.length));
  } catch {
    return null;
  }
};

const relationshipKey = (left: string, right: string): string =>
  left < right
    ? `${left.length}:${left}${right.length}:${right}`
    : `${right.length}:${right}${left.length}:${left}`;

const isLegacyCleanupQuery = (query: NamedQuery): boolean => query.id === GRAPH_CLEANUP_QUERY_ID;
const isAnchorCleanupQuery = (query: NamedQuery): boolean => cleanupAnchorIdFromQueryId(query.id) !== null;
const isCleanupQuery = (query: NamedQuery): boolean =>
  isLegacyCleanupQuery(query) || isAnchorCleanupQuery(query) || query.id === GRAPH_CLEANUP_ISOLATES_QUERY_ID;

const cleanupTargets = (query: NamedQuery): { nodeIds: string[]; edgeKeys: string[] } => {
  if (query.producer.kind !== "pipeline") return { nodeIds: [], edgeKeys: [] };
  const nodeIds: string[] = [];
  const edgeKeys: string[] = [];
  const collect = (source: Source): void => {
    if (source.kind === "byId") nodeIds.push(...source.ids);
    else if (source.kind === "byEdgeId") edgeKeys.push(...source.keys);
    else if (source.kind === "or") source.sources.forEach(collect);
  };
  collect(query.producer.source);
  return { nodeIds, edgeKeys };
};

const cleanupBranchCount = (query: NamedQuery): number =>
  query.producer.kind === "pipeline" && query.producer.source.kind === "or"
    ? query.producer.source.sources.length
    : 0;

/** Query projection backing collapsed-node markers and the per-node expand action. */
export const selectCollapsedCleanupAnchors: QueryProjection<CollapsedCleanupAnchorSummary[]> = (queries) =>
  cachedCollapsedCleanupAnchors(queries);

const collapsedCleanupAnchorCache = new WeakMap<readonly NamedQuery[], CollapsedCleanupAnchorSummary[]>();

const cachedCollapsedCleanupAnchors = (
  queries: readonly NamedQuery[]
): CollapsedCleanupAnchorSummary[] => {
  const cached = collapsedCleanupAnchorCache.get(queries);
  if (cached) return cached;
  const summaries = queries.flatMap((query) => {
    if (query.enabled === false) return [];
    const anchorId = cleanupAnchorIdFromQueryId(query.id);
    if (!anchorId) return [];
    const nodeCount = cleanupTargets(query).nodeIds.length;
    return nodeCount > 0 ? [{ anchorId, branchCount: cleanupBranchCount(query), nodeCount }] : [];
  }).sort((left, right) => left.anchorId.localeCompare(right.anchorId));
  collapsedCleanupAnchorCache.set(queries, summaries);
  return summaries;
};

const visibleGraph = (brain: GraphologyBrain) => {
  const queries = useNamedQueryStore.getState().queries.filter((query) => !isCleanupQuery(query));
  const derived = evaluateTraversal(brain, queries);
  const nodes = new Set<string>();
  const adjacency = new Map<string, Set<string>>();
  const relationships = new Map<string, VisibleRelationship>();

  brain.graph.forEachNode((nodeId) => {
    if (derived.hiddenNodeIds.has(nodeId)) return;
    nodes.add(nodeId);
    adjacency.set(nodeId, new Set());
  });
  brain.graph.forEachEdge((edgeKey, _attributes, source, target) => {
    if (derived.hiddenEdgeKeys.has(edgeKey) || !nodes.has(source) || !nodes.has(target)) return;
    const key = relationshipKey(source, target);
    const relationship = relationships.get(key) ?? {
      nodes: source < target ? [source, target] : [target, source],
      edgeKeys: [],
    };
    relationship.edgeKeys.push(String(edgeKey));
    relationships.set(key, relationship);
    adjacency.get(source)?.add(target);
    adjacency.get(target)?.add(source);
  });
  for (const relationship of relationships.values()) relationship.edgeKeys.sort();
  return { nodes, adjacency, relationships, pinnedNodeIds: derived.pinnedNodeIds };
};

const connectedComponents = (
  nodeIds: Iterable<string>,
  adjacency: ReadonlyMap<string, ReadonlySet<string>>
): string[][] => {
  const unseen = new Set(nodeIds);
  const components: string[][] = [];
  while (unseen.size > 0) {
    const start = [...unseen].sort()[0];
    if (!start) break;
    const stack = [start];
    const component: string[] = [];
    unseen.delete(start);
    while (stack.length > 0) {
      const nodeId = stack.pop();
      if (!nodeId) continue;
      component.push(nodeId);
      for (const neighborId of adjacency.get(nodeId) ?? []) {
        if (unseen.delete(neighborId)) stack.push(neighborId);
      }
    }
    components.push(component.sort());
  }
  return components;
};

const bridgeKeysFor = (
  component: readonly string[],
  adjacency: ReadonlyMap<string, ReadonlySet<string>>
): Set<string> => {
  let clock = 0;
  const discovered = new Map<string, number>();
  const low = new Map<string, number>();
  const bridges = new Set<string>();
  const visit = (nodeId: string, parentId: string | undefined): void => {
    clock += 1;
    discovered.set(nodeId, clock);
    low.set(nodeId, clock);
    for (const neighborId of adjacency.get(nodeId) ?? []) {
      if (neighborId === parentId) continue;
      if (!discovered.has(neighborId)) {
        visit(neighborId, nodeId);
        low.set(nodeId, Math.min(low.get(nodeId)!, low.get(neighborId)!));
        if (low.get(neighborId)! > discovered.get(nodeId)!) {
          bridges.add(relationshipKey(nodeId, neighborId));
        }
      } else {
        low.set(nodeId, Math.min(low.get(nodeId)!, discovered.get(neighborId)!));
      }
    }
  };
  for (const nodeId of component) if (!discovered.has(nodeId)) visit(nodeId, undefined);
  return bridges;
};

interface BranchBlock {
  nodeIds: string[];
  edgeKeys: string[];
}

const highestDegreeNode = (
  component: readonly string[],
  adjacency: ReadonlyMap<string, ReadonlySet<string>>
): string =>
  [...component].sort((left, right) => {
    const difference = (adjacency.get(right)?.size ?? 0) - (adjacency.get(left)?.size ?? 0);
    return difference || left.localeCompare(right);
  })[0]!;

/**
 * Find visible, unpinned branches attached to each component's highest-degree
 * hub. Reciprocal/parallel edges are one relationship for this analysis.
 */
export const analyzeGraphCleanup = (brain: GraphologyBrain): GraphCleanupAnalysis => {
  const { nodes, adjacency, relationships, pinnedNodeIds } = visibleGraph(brain);
  const branches: CleanableBranch[] = [];
  const isolatedNodeIds: string[] = [];

  for (const component of connectedComponents(nodes, adjacency)) {
    if (component.length === 1 && (adjacency.get(component[0])?.size ?? 0) === 0) {
      if (!pinnedNodeIds.has(component[0]!)) isolatedNodeIds.push(component[0]!);
      continue;
    }
    const bridgeKeys = bridgeKeysFor(component, adjacency);
    if (bridgeKeys.size === 0) continue;

    const blockByNode = new Map<string, number>();
    const blocks: BranchBlock[] = [];
    for (const start of component) {
      if (blockByNode.has(start)) continue;
      const blockId = blocks.length;
      const nodeIds: string[] = [];
      const stack = [start];
      blockByNode.set(start, blockId);
      while (stack.length > 0) {
        const nodeId = stack.pop();
        if (!nodeId) continue;
        nodeIds.push(nodeId);
        for (const neighborId of adjacency.get(nodeId) ?? []) {
          if (bridgeKeys.has(relationshipKey(nodeId, neighborId)) || blockByNode.has(neighborId)) continue;
          blockByNode.set(neighborId, blockId);
          stack.push(neighborId);
        }
      }
      blocks.push({ nodeIds: nodeIds.sort(), edgeKeys: [] });
    }

    const neighbors = new Map<number, Array<{ blockId: number; relationship: VisibleRelationship }>>();
    for (const [key, relationship] of relationships) {
      const [left, right] = relationship.nodes;
      const leftBlock = blockByNode.get(left);
      const rightBlock = blockByNode.get(right);
      if (leftBlock === undefined || rightBlock === undefined) continue;
      if (leftBlock === rightBlock) {
        blocks[leftBlock]!.edgeKeys.push(...relationship.edgeKeys);
        continue;
      }
      if (!bridgeKeys.has(key)) continue;
      const link = (from: number, to: number) => {
        const current = neighbors.get(from) ?? [];
        current.push({ blockId: to, relationship });
        neighbors.set(from, current);
      };
      link(leftBlock, rightBlock);
      link(rightBlock, leftBlock);
    }
    for (const block of blocks) block.edgeKeys.sort();

    const rootBlockId = blockByNode.get(highestDegreeNode(component, adjacency));
    if (rootBlockId === undefined) continue;

    const subtree = (blockId: number, parentId: number | undefined) => {
      const block = blocks[blockId]!;
      const nodeIds = [...block.nodeIds];
      const edgeKeys = [...block.edgeKeys];
      // A high-degree node is part of the readable backbone, not merely a
      // branch member. Without this, a second hub (Human) hanging off the
      // highest-degree root (Jesus) is swallowed with all of its leaves.
      let retained = block.nodeIds.some(
        (nodeId) => pinnedNodeIds.has(nodeId) || (adjacency.get(nodeId)?.size ?? 0) >= RETAINED_HUB_MIN_DEGREE
      );
      for (const child of neighbors.get(blockId) ?? []) {
        if (child.blockId === parentId) continue;
        const childSubtree = subtree(child.blockId, blockId);
        nodeIds.push(...childSubtree.nodeIds);
        edgeKeys.push(...childSubtree.edgeKeys, ...child.relationship.edgeKeys);
        retained ||= childSubtree.retained;
      }
      return { nodeIds: nodeIds.sort(), edgeKeys: edgeKeys.sort(), retained };
    };

    const inspect = (blockId: number, parentId: number, incoming: VisibleRelationship): void => {
      const candidate = subtree(blockId, parentId);
      if (!candidate.retained) {
        const [left, right] = incoming.nodes;
        branches.push({
          anchorId: blockByNode.get(left) === parentId ? left : right,
          nodeIds: candidate.nodeIds,
          edgeKeys: [...candidate.edgeKeys, ...incoming.edgeKeys].sort(),
        });
        return;
      }
      for (const child of neighbors.get(blockId) ?? []) {
        if (child.blockId !== parentId) inspect(child.blockId, blockId, child.relationship);
      }
    };

    for (const child of neighbors.get(rootBlockId) ?? []) {
      inspect(child.blockId, rootBlockId, child.relationship);
    }
  }

  branches.sort((left, right) =>
    left.anchorId.localeCompare(right.anchorId) || left.nodeIds.join("\u0000").localeCompare(right.nodeIds.join("\u0000"))
  );
  isolatedNodeIds.sort();
  return {
    branches,
    isolatedNodeIds,
    nodeIds: [...new Set([...branches.flatMap((branch) => branch.nodeIds), ...isolatedNodeIds])].sort(),
    edgeKeys: [...new Set(branches.flatMap((branch) => branch.edgeKeys))].sort(),
  };
};

export const isGraphCleanupActive = (): boolean => {
  return useNamedQueryStore.getState().queries.some(
    (query) => isCleanupQuery(query) && query.enabled !== false
  );
};

/** Number of nodes captured by the cleanup query currently held in memory. */
export const graphCleanupNodeCount = (): number => {
  return useNamedQueryStore.getState().queries
    .filter((query) => isCleanupQuery(query) && query.enabled !== false)
    .reduce((count, query) => count + cleanupTargets(query).nodeIds.length, 0);
};

/** Collapse the visible cleanup branches belonging to one explicit anchor. */
export const collapseBranch = (brain: GraphologyBrain, anchorId: string): CleanableBranch[] => {
  const branches = analyzeGraphCleanup(brain).branches.filter((branch) => branch.anchorId === anchorId);
  if (branches.length === 0) return [];

  upsertTransientSystemQuery({
    id: cleanupQueryIdForAnchor(anchorId),
    slugBase: `cleanup_branch_${slugifyHandle(anchorId)}`,
    label: `Collapsed branch (${branches.length}, ${branches.flatMap((branch) => branch.nodeIds).length} nodes)`,
    action: "hide",
    target: "both",
    enabled: true,
    source: {
      kind: "or",
      sources: branches.map((branch) => ({
        kind: "or",
        sources: [byId(branch.nodeIds), byEdgeId(branch.edgeKeys)],
      })),
    },
  });
  return branches;
};

/** Hide current cleanup candidates behind one transient, query-witnessed action. */
export const cleanUpGraph = (brain: GraphologyBrain): GraphCleanupAnalysis => {
  const analysis = analyzeGraphCleanup(brain);
  const store = useNamedQueryStore.getState();
  const existingById = new Map(store.queries.map((query) => [query.id, query]));
  if (existingById.has(GRAPH_CLEANUP_QUERY_ID)) store.setEnabled(GRAPH_CLEANUP_QUERY_ID, false);

  const grouped = new Map<string, CleanableBranch[]>();
  for (const branch of analysis.branches) {
    const branches = grouped.get(branch.anchorId) ?? [];
    branches.push(branch);
    grouped.set(branch.anchorId, branches);
  }
  const nextIds = new Set<string>();
  const upsertCleanup = (id: string, label: string, source: Source) => {
    nextIds.add(id);
    upsertTransientSystemQuery({
      id,
      slugBase: `cleanup_${slugifyHandle(label)}`,
      label,
      action: "hide",
      target: "both",
      enabled: true,
      source,
    });
  };
  for (const [anchorId, branches] of [...grouped].sort(([left], [right]) => left.localeCompare(right))) {
    upsertCleanup(cleanupQueryIdForAnchor(anchorId), `Collapsed branches (${branches.length}, ${branches.flatMap((branch) => branch.nodeIds).length} nodes)`, {
      kind: "or",
      sources: branches.map((branch) => ({ kind: "or", sources: [byId(branch.nodeIds), byEdgeId(branch.edgeKeys)] })),
    });
  }
  if (analysis.isolatedNodeIds.length > 0) {
    upsertCleanup(GRAPH_CLEANUP_ISOLATES_QUERY_ID, `Pruned disconnected nodes (${analysis.isolatedNodeIds.length})`, byId(analysis.isolatedNodeIds));
  }
  for (const query of store.queries) {
    if ((isAnchorCleanupQuery(query) || query.id === GRAPH_CLEANUP_ISOLATES_QUERY_ID) && !nextIds.has(query.id)) {
      store.setEnabled(query.id, false);
    }
  }
  return analysis;
};

/** Restore the graph by disabling cleanup; data and topology were never removed. */
export const expandGraphCleanup = (): void => {
  const store = useNamedQueryStore.getState();
  for (const query of store.queries) if (isCleanupQuery(query)) store.setEnabled(query.id, false);
};

/** Restore only the branches visually collapsed under one retained anchor node. */
export const expandCleanupAt = (anchorId: string): void => {
  const id = cleanupQueryIdForAnchor(anchorId);
  if (useNamedQueryStore.getState().queries.some((query) => query.id === id)) {
    useNamedQueryStore.getState().setEnabled(id, false);
  }
};
