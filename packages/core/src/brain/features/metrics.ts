import Graph from "graphology";
import betweennessCentrality from "graphology-metrics/centrality/betweenness";
import { degreeCentrality } from "graphology-metrics/centrality/degree";
import pagerank from "graphology-metrics/centrality/pagerank";

import { isEntityActive } from "../../lib/graphAttrHelpers";
import type {
  SemanticLinkAttributes,
  SemanticNodeAttributes,
} from "../../semanticBrain.types";
import type { BrainCore } from "../core/types";

export type CentralityKind = "pagerank" | "betweenness" | "degree";

export interface CentralityResult {
  scores: Map<string, number>;
  truncated: boolean;
}

export interface MetricsFeatureAPI {
  getCentrality(kind: CentralityKind, opts?: { activeOnly?: boolean }): CentralityResult;
  getTopHubs(kind: CentralityKind, n: number, opts?: { activeOnly?: boolean }): string[];
}

/** Above this order, betweenness (O(V·E)) risks multi-second frames, so it falls back to degree centrality and flags `truncated: true`. */
const BETWEENNESS_ORDER_LIMIT = 5000;

export function metricsFeature<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
>(core: BrainCore<N, L>): MetricsFeatureAPI {
  // Cache keyed by (kind, activeOnly), invalidated whenever topologyVersion moves.
  // Paint-only mutations (selection/hover/dim) don't bump topologyVersion, so those cheap paints never bust this cache.
  const cache = new Map<string, { version: number; result: CentralityResult }>();

  const cacheKey = (kind: CentralityKind, activeOnly: boolean) =>
    `${kind}:${activeOnly ? "active" : "all"}`;

  // Filtered copy of the raw graph containing only active nodes and edges whose
  // both endpoints are active. Manual copy on purpose, to avoid pulling in graphology-operators here.
  const buildActiveSubgraph = (source: Graph<N, L>): Graph<N, L> => {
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

  const toScoreMap = (mapping: Record<string, number>): Map<string, number> =>
    new Map(Object.entries(mapping));

  const compute = (kind: CentralityKind, activeOnly: boolean): CentralityResult => {
    const rawGraph = core.algorithmGraph;
    const graph = activeOnly ? buildActiveSubgraph(rawGraph) : rawGraph;

    if (graph.order === 0) {
      return { scores: new Map(), truncated: false };
    }

    switch (kind) {
      case "pagerank":
        // getEdgeWeight is required by the type; null => uniform (unweighted) walk.
        return {
          scores: toScoreMap(pagerank(graph, { getEdgeWeight: null })),
          truncated: false,
        };
      case "degree":
        return { scores: toScoreMap(degreeCentrality(graph)), truncated: false };
      case "betweenness": {
        if (rawGraph.order > BETWEENNESS_ORDER_LIMIT) {
          return { scores: toScoreMap(degreeCentrality(graph)), truncated: true };
        }
        return {
          scores: toScoreMap(betweennessCentrality(graph)),
          truncated: false,
        };
      }
    }
  };

  const getCentrality: MetricsFeatureAPI["getCentrality"] = (kind, opts) => {
    const activeOnly = opts?.activeOnly ?? false;
    const key = cacheKey(kind, activeOnly);
    const version = core.topologyVersion;

    const cached = cache.get(key);
    if (cached && cached.version === version) {
      return cached.result;
    }

    const result = compute(kind, activeOnly);
    cache.set(key, { version, result });
    return result;
  };

  const getTopHubs: MetricsFeatureAPI["getTopHubs"] = (kind, n, opts) => {
    if (n <= 0) return [];
    const { scores } = getCentrality(kind, opts);
    return [...scores.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([id]) => id);
  };

  return { getCentrality, getTopHubs };
}
