import { isEntityActive } from "../../lib/graphAttrHelpers";
import type {
  ExportGraphOptions,
  SemanticGraphPayload,
  SemanticLinkAttributes,
  SemanticNodeAttributes,
} from "../../semanticBrain.types";
import type { BrainCore } from "../core/types";

export interface ExportFeatureAPI<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
> {
  exportGraph: (options?: ExportGraphOptions) => SemanticGraphPayload<N, L>;
}

export interface ExportGraphSource<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
> {
  forEachNode(callback: (nodeId: string, attributes: N) => void): void;
  forEachEdge(
    callback: (
      edgeKey: string,
      attributes: L,
      source: string,
      target: string
    ) => void
  ): void;
}

export function exportFeature<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
>(core: BrainCore<N, L>): ExportFeatureAPI<N, L> {
  return {
    exportGraph: (options) => exportGraphPayload(core.graph, options),
  };
}

const exportGraphPayload = <
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
>(
  graph: ExportGraphSource<N, L>,
  options?: ExportGraphOptions
): SemanticGraphPayload<N, L> => {
  const includeInactive = options?.includeInactive ?? false;
  const nodes: N[] = [];
  const visibleIds = new Set<string>();

  graph.forEachNode((nodeId, attributes) => {
    if (!includeInactive && !isEntityActive(attributes)) {
      return;
    }
    visibleIds.add(nodeId);
    nodes.push({ ...attributes, id: nodeId } as N);
  });

  const links: L[] = [];
  graph.forEachEdge((edgeKey, attributes, source, target) => {
    if (
      !includeInactive &&
      (!isEntityActive(attributes) ||
        !visibleIds.has(source) ||
        !visibleIds.has(target))
    ) {
      return;
    }
    const resolvedId =
      (attributes.id as string | undefined) ??
      (edgeKey ? String(edgeKey) : undefined);
    if (!resolvedId) {
      throw new Error("Edge is missing canonical id during export.");
    }

    links.push({
      ...attributes,
      id: resolvedId,
      source,
      target,
    } as L);
  });

  return { nodes, links };
};
