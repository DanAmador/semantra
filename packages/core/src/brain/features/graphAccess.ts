import type {
  SemanticLinkAttributes,
  SemanticNodeAttributes,
} from "../../semanticBrain.types";
import type { BrainCore } from "../core/types";

export interface GraphAccessFeatureAPI<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
> {
  getNodesByType: (type: string) => string[];
  getNodeAttributes: (nodeId: string) => N | undefined;
  getEdgeAttributes: (edgeKey: string) => L | undefined;
  hasNode: (nodeId: string) => boolean;
  hasEdge: (edgeKey: string) => boolean;
}

export function graphAccessFeature<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
>(core: BrainCore<N, L>): GraphAccessFeatureAPI<N, L> {
  return {
    getNodesByType: (type) => {
      const matches: string[] = [];
      core.graph.forEachNode((nodeId, attributes) => {
        if (attributes.type === type) {
          matches.push(nodeId);
        }
      });
      return matches;
    },
    getNodeAttributes: (nodeId) => core.graph.getNodeAttributes(nodeId),
    getEdgeAttributes: (edgeKey) => core.graph.getEdgeAttributes(edgeKey),
    hasNode: (nodeId) => core.graph.hasNode(nodeId),
    hasEdge: (edgeKey) => core.graph.hasEdge(edgeKey),
  };
}
