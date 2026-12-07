import Graph from "graphology";
import {
  bidirectional as unweightedBidirectional,
  edgePathFromNodePath,
} from "graphology-shortest-path";
import { bidirectional as dijkstraBidirectional } from "graphology-shortest-path/dijkstra";
import { allSimplePaths } from "graphology-simple-path";

import { isEntityActive } from "../../lib/graphAttrHelpers";
import type {
  ExplanationConstraints,
  ExplanationParams,
  ExplanationPath,
  ExplanationResult,
  SemanticLinkAttributes,
  SemanticNodeAttributes,
} from "../../semanticBrain.types";
import type { BrainCore, GraphFacade } from "../core/types";

export interface ShortestPathResult {
  nodeIds: string[];
  edgeKeys: string[];
}

export interface AllPathsResult {
  paths: string[][];
  truncated: boolean;
}

const DEFAULT_ALL_PATHS_LIMIT = 20;

export interface PathfindingFeatureAPI {
  findExplanationSubgraph: (
    params: ExplanationParams
  ) => ExplanationResult | null;
  setNodeKindActive: (kind: string, active: boolean) => void;
  setLinkKindActive: (kind: string, active: boolean) => void;
  isEdgeActive: (edgeKey: string) => boolean;
  findShortestPath: (
    sourceId: string,
    targetId: string,
    opts?: { weighted?: boolean; activeOnly?: boolean }
  ) => ShortestPathResult | null;
  findAllPaths: (
    sourceId: string,
    targetId: string,
    opts: { maxDepth: number; limit?: number; activeOnly?: boolean }
  ) => AllPathsResult;
}

type ResolvedExplanationConstraints = Required<ExplanationConstraints>;

interface DirectedPathResult {
  nodes: string[];
  edgeKeys: string[];
  cost: number;
}

interface ResolveDirectedPathArgs<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
> {
  graph: GraphFacade<N, L>;
  sourceId: string;
  targetId: string;
  constraints: ResolvedExplanationConstraints;
  isNodeActive: (nodeId: string) => boolean;
  getEdgeWeight: (edgeKey: string, attributes: L) => number;
}

interface FindExplanationSubgraphArgs<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
> {
  graph: GraphFacade<N, L>;
  params: ExplanationParams;
  isNodeActive: (nodeId: string) => boolean;
  getEdgeWeight: (edgeKey: string, attributes: L) => number;
}

const createActiveUndirectedView = <
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
>(
  graph: GraphFacade<N, L>
): Graph<N, L> => {
  const filtered = new Graph<N, L>({
    type: "undirected",
    multi: true,
  });

  graph.forEachNode((nodeId, attributes) => {
    if (!isEntityActive(attributes)) return;
    filtered.addNode(nodeId, { ...attributes } as N);
  });

  graph.forEachEdge((edgeKey, attributes, source, target) => {
    if (!isEntityActive(attributes)) return;
    if (filtered.hasNode(source) && filtered.hasNode(target)) {
      filtered.addUndirectedEdgeWithKey(edgeKey, source, target, {
        ...attributes,
      } as L);
    }
  });

  return filtered;
};

const getDefaultEdgeWeight = <
  L extends SemanticLinkAttributes
>(
  _edgeKey: string,
  attributes: L
): number => (attributes.weight as number | undefined) ?? 1.0;

const findBfsPath = <
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
>(
  graph: Graph<N, L>,
  sourceId: string,
  targetId: string
): string[] | null => {
  const visited = new Set<string>();
  const parent = new Map<string, string | null>();
  const queue: string[] = [];

  visited.add(sourceId);
  parent.set(sourceId, null);
  queue.push(sourceId);

  while (queue.length > 0) {
    const current = queue.shift() as string;
    if (current === targetId) break;

    graph.forEachNeighbor(current, (neighbor) => {
      if (!visited.has(neighbor)) {
        visited.add(neighbor);
        parent.set(neighbor, current);
        queue.push(neighbor);
      }
    });
  }

  if (!visited.has(targetId)) return null;

  const path: string[] = [];
  let cursor: string | null = targetId;
  while (cursor) {
    path.push(cursor);
    cursor = parent.get(cursor) ?? null;
  }

  return path.reverse();
};

const resolveDirectedExplanationPath = <
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
>({
  graph,
  sourceId,
  targetId,
  constraints,
  isNodeActive,
  getEdgeWeight,
}: ResolveDirectedPathArgs<N, L>): DirectedPathResult | null => {
  if (sourceId === targetId) {
    return { nodes: [sourceId], edgeKeys: [], cost: 0 };
  }

  if (!graph.hasNode(sourceId) || !graph.hasNode(targetId)) {
    return null;
  }

  if (!isNodeActive(sourceId) || !isNodeActive(targetId)) {
    return null;
  }

  const filteredGraph = createActiveUndirectedView(graph);

  const getWeight = (edgeKey: string, attributes: L): number => {
    if (constraints.allowedPredicates.length > 0) {
      const predicateType = attributes.type;
      if (!predicateType || !constraints.allowedPredicates.includes(predicateType)) {
        return Infinity;
      }
    }

    return getEdgeWeight(edgeKey, attributes);
  };

  let nodePath = dijkstraBidirectional(
    filteredGraph,
    sourceId,
    targetId,
    getWeight
  );

  if (!nodePath || nodePath.length === 0) {
    nodePath = findBfsPath(filteredGraph, sourceId, targetId) ?? [];
  }

  if (!nodePath || nodePath.length === 0) {
    return null;
  }

  if (nodePath.length - 1 > constraints.maxDepth) {
    return null;
  }

  const edgeKeys: string[] = [];
  let totalCost = 0;

  for (let i = 0; i < nodePath.length - 1; i++) {
    const fromNode = nodePath[i];
    const toNode = nodePath[i + 1];
    const candidateEdges = filteredGraph.edges(fromNode, toNode) || [];
    const edgeKey = candidateEdges[0];

    if (!edgeKey || !graph.hasEdge(edgeKey)) {
      return null;
    }

    edgeKeys.push(edgeKey);
    const edgeAttrs = graph.getEdgeAttributes(edgeKey) as L;
    const weight = getEdgeWeight(edgeKey, edgeAttrs);
    totalCost += weight;

    if (totalCost > constraints.maxCost) {
      return null;
    }
  }

  return { nodes: nodePath, edgeKeys, cost: totalCost };
};

const findExplanationSubgraphInGraph = <
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
>({
  graph,
  params,
  isNodeActive,
  getEdgeWeight,
}: FindExplanationSubgraphArgs<N, L>): ExplanationResult | null => {
  const { anchorNodeId, targetNodeIds, constraints = {} } = params;

  if (!anchorNodeId || !graph.hasNode(anchorNodeId)) {
    return null;
  }

  if (!isNodeActive(anchorNodeId)) {
    return null;
  }

  const resolvedConstraints: ResolvedExplanationConstraints = {
    maxDepth: constraints.maxDepth ?? Number.POSITIVE_INFINITY,
    maxCost: constraints.maxCost ?? Number.POSITIVE_INFINITY,
    allowedPredicates: constraints.allowedPredicates ?? [],
  };

  const validTargets = targetNodeIds.filter(
    (targetId) =>
      targetId &&
      targetId !== anchorNodeId &&
      graph.hasNode(targetId) &&
      isNodeActive(targetId)
  );

  if (validTargets.length === 0) {
    return null;
  }

  const allSelected = Array.from(
    new Set<string>([anchorNodeId, ...validTargets])
  );
  if (allSelected.length < 2) {
    return null;
  }

  const connectedNodes = new Set<string>();
  const connectedEdges = new Set<string>();
  const explanationPaths: ExplanationPath[] = [];
  let totalCost = 0;

  for (let i = 0; i < allSelected.length; i++) {
    for (let j = i + 1; j < allSelected.length; j++) {
      const from = allSelected[i];
      const to = allSelected[j];
      const path = resolveDirectedExplanationPath({
        graph,
        sourceId: from,
        targetId: to,
        constraints: resolvedConstraints,
        isNodeActive,
        getEdgeWeight,
      });
      if (!path) continue;

      path.nodes.forEach((nodeId) => connectedNodes.add(nodeId));
      path.edgeKeys.forEach((edgeKey) => connectedEdges.add(edgeKey));

      explanationPaths.push({
        targetId: to,
        nodes: path.nodes,
        edgeKeys: path.edgeKeys,
        cost: path.cost,
        length: path.nodes.length - 1,
      });

      totalCost += path.cost;
    }
  }

  if (explanationPaths.length === 0) {
    return null;
  }

  return {
    nodes: connectedNodes,
    edges: connectedEdges,
    paths: explanationPaths,
    totalCost,
  };
};

export function pathfindingFeature<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
>(core: BrainCore<N, L>): PathfindingFeatureAPI {
  const isNodeActive = (nodeId: string): boolean => {
    const attributes = core.graph.getNodeAttributes(nodeId) as N | undefined;
    if (!attributes) return false;
    return isEntityActive(attributes);
  };

  const isEdgeActive = (edgeKey: string): boolean => {
    const attributes = core.graph.getEdgeAttributes(edgeKey) as L | undefined;
    if (!attributes) return false;
    return isEntityActive(attributes);
  };

  const findExplanationSubgraph = (
    params: ExplanationParams
  ): ExplanationResult | null =>
    findExplanationSubgraphInGraph({
      graph: core.graph,
      params,
      isNodeActive,
      getEdgeWeight: getDefaultEdgeWeight,
    });

  // Filtered copy of the raw algorithm graph with only active nodes and edges whose both
  // endpoints are active, mirroring the activeOnly convention in metrics.ts / communities.ts.
  const buildActiveAlgorithmSubgraph = (source: Graph<N, L>): Graph<N, L> => {
    const sub = new Graph<N, L>({ multi: true, type: "directed" });

    source.forEachNode((nodeId, attrs) => {
      if (isEntityActive(attrs)) {
        sub.addNode(nodeId, attrs);
      }
    });

    source.forEachEdge((edgeKey, attrs, sourceNode, targetNode) => {
      if (sub.hasNode(sourceNode) && sub.hasNode(targetNode)) {
        sub.addEdgeWithKey(edgeKey, sourceNode, targetNode, attrs);
      }
    });

    return sub;
  };

  const resolveAlgorithmGraph = (activeOnly: boolean): Graph<N, L> => {
    const rawGraph = core.algorithmGraph;
    return activeOnly ? buildActiveAlgorithmSubgraph(rawGraph) : rawGraph;
  };

  const findShortestPath: PathfindingFeatureAPI["findShortestPath"] = (
    sourceId,
    targetId,
    opts
  ) => {
    const weighted = opts?.weighted ?? false;
    const activeOnly = opts?.activeOnly ?? false;
    const graph = resolveAlgorithmGraph(activeOnly);

    if (!graph.hasNode(sourceId) || !graph.hasNode(targetId)) {
      return null;
    }

    const nodePath = weighted
      ? dijkstraBidirectional(graph, sourceId, targetId, getDefaultEdgeWeight)
      : unweightedBidirectional(graph, sourceId, targetId);

    if (!nodePath || nodePath.length === 0) {
      return null;
    }

    const edgeKeys = edgePathFromNodePath(graph, nodePath);

    return { nodeIds: nodePath, edgeKeys };
  };

  const findAllPaths: PathfindingFeatureAPI["findAllPaths"] = (
    sourceId,
    targetId,
    opts
  ) => {
    const { maxDepth } = opts;
    const limit = opts.limit ?? DEFAULT_ALL_PATHS_LIMIT;
    const activeOnly = opts.activeOnly ?? false;
    const graph = resolveAlgorithmGraph(activeOnly);

    if (!graph.hasNode(sourceId) || !graph.hasNode(targetId)) {
      return { paths: [], truncated: false };
    }

    const allPaths = allSimplePaths(graph, sourceId, targetId, { maxDepth });

    if (allPaths.length > limit) {
      return { paths: allPaths.slice(0, limit), truncated: true };
    }

    return { paths: allPaths, truncated: false };
  };

  const setNodeKindActive = (kind: string, active: boolean) => {
    core.graph.forEachNode((nodeId, attributes) => {
      const nodeKind = attributes.type ?? null;
      if (nodeKind !== kind) return;
      const wasActive = isEntityActive(attributes);
      if (wasActive === active) return;
      core.mutate.updateNode(nodeId, { active } as Partial<N>);
    });
  };

  const setLinkKindActive = (kind: string, active: boolean) => {
    core.graph.forEachEdge((edgeKey, attributes) => {
      const linkKind = attributes.type ?? null;
      if (linkKind !== kind) return;
      const wasActive = isEntityActive(attributes);
      if (wasActive === active) return;
      core.mutate.updateEdge(edgeKey, { active } as Partial<L>);
    });
  };

  return {
    findExplanationSubgraph,
    setNodeKindActive,
    setLinkKindActive,
    isEdgeActive,
    findShortestPath,
    findAllPaths,
  };
}
