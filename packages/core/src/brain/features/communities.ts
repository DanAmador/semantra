import Graph from "graphology";
import louvain from "graphology-communities-louvain";
import { toSimple, toUndirected } from "graphology-operators";

import { isEntityActive } from "../../lib/graphAttrHelpers";
import type {
  SemanticLinkAttributes,
  SemanticNodeAttributes,
} from "../../semanticBrain.types";
import type { BrainCore } from "../core/types";

export interface CommunitiesResult {
  /** nodeId -> community id (contiguous integers assigned by louvain). */
  assignments: Map<string, number>;
  /** Number of distinct communities. */
  count: number;
  /** Modularity of the final partition. */
  modularity: number;
}

export interface CommunitiesFeatureAPI {
  getCommunities(opts?: {
    resolution?: number;
    activeOnly?: boolean;
  }): CommunitiesResult;
}

/** Deterministic seeded PRNG (mulberry32) for louvain's `rng` option, so repeated runs return identical assignments; never use Math.random here. */
const FIXED_SEED = 0x9e3779b9;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function communitiesFeature<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
>(core: BrainCore<N, L>): CommunitiesFeatureAPI {
  // Cache keyed by (resolution, activeOnly), invalidated whenever topologyVersion moves.
  // Paint-only mutations (selection/hover/dim) don't bump topologyVersion, so cheap paints never bust this cache.
  const cache = new Map<string, { version: number; result: CommunitiesResult }>();

  const cacheKey = (resolution: number | undefined, activeOnly: boolean) =>
    `${resolution ?? "default"}:${activeOnly ? "active" : "all"}`;

  // Louvain rejects multigraphs and treats edges as undirected, so the raw
  // (directed, multi) algorithm graph is collapsed via toSimple(toUndirected(...)).
  // With `activeOnly`, the copy is restricted to active nodes/edges before collapsing.
  const buildLouvainInput = (activeOnly: boolean): Graph<N, L> => {
    const rawGraph = core.algorithmGraph;

    let source: Graph<N, L>;
    if (activeOnly) {
      source = new Graph<N, L>({ multi: true, type: "directed" });
      rawGraph.forEachNode((nodeId, attrs) => {
        if (isEntityActive(attrs)) {
          source.addNode(nodeId, attrs);
        }
      });
      rawGraph.forEachEdge((edgeKey, attrs, sourceNode, targetNode) => {
        if (source.hasNode(sourceNode) && source.hasNode(targetNode)) {
          source.addEdgeWithKey(edgeKey, sourceNode, targetNode, attrs);
        }
      });
    } else {
      source = rawGraph;
    }

    // toUndirected merges reciprocal edges; toSimple removes remaining parallel edges, since louvain requires a simple, undirected graph.
    return toSimple(toUndirected(source));
  };

  const compute = (
    resolution: number | undefined,
    activeOnly: boolean
  ): CommunitiesResult => {
    const graph = buildLouvainInput(activeOnly);

    if (graph.order === 0) {
      return { assignments: new Map(), count: 0, modularity: 0 };
    }

    const detailed = louvain.detailed(graph, {
      // Seeded, deterministic rng → identical assignments across calls.
      rng: mulberry32(FIXED_SEED),
      // Pass resolution through; omit when unset so louvain uses its default.
      ...(resolution === undefined ? {} : { resolution }),
    });

    return {
      assignments: new Map(Object.entries(detailed.communities)),
      count: detailed.count,
      modularity: detailed.modularity,
    };
  };

  const getCommunities: CommunitiesFeatureAPI["getCommunities"] = (opts) => {
    const resolution = opts?.resolution;
    const activeOnly = opts?.activeOnly ?? false;
    const key = cacheKey(resolution, activeOnly);
    const version = core.topologyVersion;

    const cached = cache.get(key);
    if (cached && cached.version === version) {
      return cached.result;
    }

    const result = compute(resolution, activeOnly);
    cache.set(key, { version, result });
    return result;
  };

  return { getCommunities };
}
