import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { resolveConnectorPathTarget } from "@/entities/query/lib/resolveConnectorPathTarget";
import type { ConnectorId } from "@/entities/query/model/connector";

/**
 * How to execute "find path" between two nodes: "connector" when a shared path-capable
 * connector owns both (via `resolveConnectorPathTarget`), "local" falls back to the
 * in-graph subgraph, null if either node is missing. Pure decision, no store writes/dispatch.
 */
export type PathPlan =
  | {
      type: "connector";
      connectorId: ConnectorId;
      sourceId: string;
      sourceEntityId: string;
      sourceLabel: string;
      targetEntityId: string;
      targetLabel: string;
    }
  | {
      type: "local";
      anchorNodeId: string;
      targetNodeId: string;
    };

const labelForNode = (brain: GraphologyBrain, nodeId: string): string => {
  const graph = brain.graph;
  return String(
    graph.hasNode(nodeId) ? (graph.getNodeAttribute(nodeId, "label") ?? nodeId) : nodeId
  );
};

/**
 * Decide how to find a path between two nodes; returns null when either is missing.
 * Delegates all connector-vs-local sniffing to `resolveConnectorPathTarget`, the single
 * seam that knows which connector (if any) owns a node and whether it declares "path".
 */
export const resolvePathPlan = (
  brain: GraphologyBrain,
  nodeAId: string,
  nodeBId: string
): PathPlan | null => {
  const graph = brain.graph;
  if (!graph.hasNode(nodeAId) || !graph.hasNode(nodeBId)) return null;

  const pathTarget = resolveConnectorPathTarget(nodeAId, nodeBId);

  if (pathTarget) {
    return {
      type: "connector",
      connectorId: pathTarget.connectorId,
      sourceId: pathTarget.sourceId,
      sourceEntityId: nodeAId,
      sourceLabel: labelForNode(brain, nodeAId),
      targetEntityId: nodeBId,
      targetLabel: labelForNode(brain, nodeBId),
    };
  }

  return {
    type: "local",
    anchorNodeId: nodeAId,
    targetNodeId: nodeBId,
  };
};
