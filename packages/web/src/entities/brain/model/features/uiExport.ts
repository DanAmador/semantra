import type { BrainCore, ExportGraphOptions } from "@semantra/core";

import type {
  BrainLinkAttributes,
  BrainNodeAttributes,
  ForceGraphPayload,
} from "../graphologyBrain.types";

import { createEmptyGraphProjection } from "@/entities/brain/lib/forceGraph";

export interface UIExportFeatureAPI {
  exportForceGraph: (options?: ExportGraphOptions) => ForceGraphPayload;
}

export function uiExportFeature(
  core: BrainCore<BrainNodeAttributes, BrainLinkAttributes>
): UIExportFeatureAPI {
  return {
    exportForceGraph: (options) => {
      const includeInactive = options?.includeInactive ?? false;
      const projection = createEmptyGraphProjection();
      const { nodes, links } = projection;
      const visibleIds = new Set<string>();

      core.graph.forEachNode((nodeId, attributes) => {
        const isActive = (attributes.active as boolean | undefined) ?? true;
        if (!includeInactive && !isActive) return;
        visibleIds.add(nodeId);
        nodes.push({ ...attributes, id: nodeId } as BrainNodeAttributes);
      });

      core.graph.forEachEdge((edgeKey, attributes, source, target) => {
        const isActive = (attributes.active as boolean | undefined) ?? true;
        if (!includeInactive && (!isActive || !visibleIds.has(source) || !visibleIds.has(target))) {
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
        } as BrainLinkAttributes);
      });

      return projection;
    },
  };
}
