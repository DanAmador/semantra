import { isEntityActive } from "../../lib/graphAttrHelpers";
import type {
  SemanticLinkAttributes,
  SemanticNodeAttributes,
} from "../../semanticBrain.types";
import type { BrainCore } from "../core/types";

export interface HopSubgraphResult {
  nodes: Set<string>;
  edges: Set<string>;
  missingAnchors: string[];
}

export interface LiveSubgraphKindsOptions {
  nodeKinds?: string[];
  linkKinds?: string[];
}

export interface HopSubgraphOptions {
  hops: number;
  edgeFilter?: string[];
}

export interface SubgraphFeatureAPI {
  getHopSubgraph: (anchors: string[], options: HopSubgraphOptions) => HopSubgraphResult;
  getLiveSubgraphForKinds: (
    options: LiveSubgraphKindsOptions
  ) => Omit<HopSubgraphResult, "missingAnchors">;
}

const normalizeEdgeFilter = (edgeFilter?: string[]) => {
  if (!edgeFilter || edgeFilter.length === 0) return null;
  return new Set(edgeFilter.map((value) => value.trim()).filter(Boolean));
};

const isEdgeAllowed = (
  edgeAttrs: SemanticLinkAttributes | undefined,
  edgeFilter: Set<string> | null
) => {
  if (!edgeFilter) return true;
  const kind = edgeAttrs?.type ?? "";
  return edgeFilter.has(kind);
};

export function subgraphFeature<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
>(core: BrainCore<N, L>): SubgraphFeatureAPI {
  return {
    getHopSubgraph: (anchors, options) => {
      const nodes = new Set<string>();
      const edges = new Set<string>();
      const missingAnchors: string[] = [];
      const maxHops = Math.max(0, Math.floor(options.hops));
      const edgeFilter = normalizeEdgeFilter(options.edgeFilter);

      const queue: Array<{ id: string; depth: number }> = [];
      const seen = new Set<string>();

      anchors.forEach((anchor) => {
        const id = String(anchor);
        if (!core.graph.hasNode(id)) {
          missingAnchors.push(id);
          return;
        }
        if (seen.has(id)) return;
        seen.add(id);
        nodes.add(id);
        queue.push({ id, depth: 0 });
      });

      while (queue.length > 0) {
        const current = queue.shift();
        if (!current) break;
        if (current.depth >= maxHops) continue;

        const edgeKeys = core.graph.edges(current.id);
        for (const edgeKey of edgeKeys) {
          const edgeAttrs = core.graph.getEdgeAttributes(edgeKey);
          if (!isEdgeAllowed(edgeAttrs, edgeFilter)) continue;

          const [sourceId, targetId] = core.graph.extremities(edgeKey);
          const neighborId = sourceId === current.id ? targetId : sourceId;
          if (!seen.has(neighborId)) {
            seen.add(neighborId);
            nodes.add(neighborId);
            queue.push({ id: neighborId, depth: current.depth + 1 });
          }
        }
      }

      core.graph.forEachEdge((edgeKey, edgeAttrs, source, target) => {
        if (!nodes.has(source) || !nodes.has(target)) return;
        if (!isEdgeAllowed(edgeAttrs, edgeFilter)) return;
        edges.add(edgeKey);
      });

      return { nodes, edges, missingAnchors };
    },
    getLiveSubgraphForKinds: ({ nodeKinds, linkKinds }) => {
      const nodes = new Set<string>();
      const edges = new Set<string>();
      const activeNodeIds = new Set<string>();
      const normalizedNodeKinds =
        nodeKinds && nodeKinds.length > 0 ? new Set(nodeKinds) : null;
      const normalizedLinkKinds =
        linkKinds && linkKinds.length > 0 ? new Set(linkKinds) : null;

      core.graph.forEachNode((nodeId, attributes) => {
        if (!isEntityActive(attributes)) return;

        activeNodeIds.add(String(nodeId));

        if (
          normalizedNodeKinds &&
          normalizedNodeKinds.has(String(attributes.type ?? ""))
        ) {
          nodes.add(String(nodeId));
        }
      });

      core.graph.forEachEdge((edgeKey, attributes, source, target) => {
        if (!isEntityActive(attributes)) return;

        const sourceId = String(source);
        const targetId = String(target);
        if (!activeNodeIds.has(sourceId) || !activeNodeIds.has(targetId)) {
          return;
        }

        const edgeKind = String(attributes.type ?? "");
        const matchesLinkKind =
          normalizedLinkKinds !== null && normalizedLinkKinds.has(edgeKind);
        const touchesPreviewedNode =
          normalizedNodeKinds !== null &&
          (nodes.has(sourceId) || nodes.has(targetId));

        if (!matchesLinkKind && !touchesPreviewedNode) {
          return;
        }

        edges.add(String(edgeKey));
      });

      return { nodes, edges };
    },
  };
}
