import { useGraphStore } from "@/entities/brain/store";
import { connectorForNode } from "@/entities/query/lib/connectorRuntime";
import type { ConnectorId } from "@/entities/query/model/connector";

export interface ConnectorPathTarget {
  connectorId: ConnectorId;
  sourceId: string;
}

/**
 * Resolves whether a connector-executed path query can run between two scene nodes;
 * both must be owned by the same path-capable connector. Returns null otherwise, and
 * the caller falls back to the in-graph explanation path.
 */
export const resolveConnectorPathTarget = (
  startNodeId: string,
  targetNodeId: string
): ConnectorPathTarget | null => {
  const brain = useGraphStore.getState().brain;
  const graph = brain.graph;
  if (!graph.hasNode(startNodeId) || !graph.hasNode(targetNodeId)) return null;

  const startAttrs = graph.getNodeAttributes(startNodeId);
  if (!startAttrs) return null;

  const connector = connectorForNode(brain, startNodeId);
  if (!connector) return null;
  if (!connector.capabilities.has("path")) return null;
  if (connectorForNode(brain, targetNodeId)?.id !== connector.id) {
    return null;
  }

  const sourceId = startAttrs.properties?.sourceId as string | undefined;
  if (!sourceId) return null;

  return { connectorId: connector.id, sourceId };
};
