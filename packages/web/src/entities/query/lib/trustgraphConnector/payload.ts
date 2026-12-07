import { normalizeGraphPayload, type GraphPayload } from "@semantra/core";

import type { RawGraphPayload } from "@/entities/brain/model/graphologyBrain";

/** The server's graph (`/trustgraph/collections/{id}/graph`) in the shape the brain takes in. */
export const toRawPayload = (graph: GraphPayload): RawGraphPayload => {
  const normalized = normalizeGraphPayload(graph);
  return {
    nodes: normalized.nodes.map((node) => ({
      id: node.id,
      label: node.label ?? null,
      type: node.type ?? null,
      tags: node.tags ?? null,
      properties: node.properties ?? null,
    })),
    links: normalized.links.map((link) => ({
      id: link.id,
      source: link.source,
      target: link.target,
      type: link.type ?? null,
      sourceLabel: null,
      targetLabel: null,
      tags: link.tags ?? null,
      properties: link.properties ?? null,
      reasoning: link.reasoning ?? null,
    })),
  };
};
