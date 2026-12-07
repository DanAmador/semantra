import { useCallback, useEffect } from "react";

import { useGraphStore , useGraphEvents } from "@/entities/brain/store";

// Maintains a cached `edgeCount` attribute on each node (active incoming + outgoing edges), kept in sync via graph events.
export const useNodeEdgeCount = () => {
  const { brain } = useGraphStore();

  const updateNodeEdgeCount = useCallback(
    (nodeId: string) => {
      const graph = brain.graph;
      if (!graph.hasNode(nodeId)) {
        return;
      }

      let count = 0;

      const incomingEdges = graph.inEdges(nodeId) ?? [];
      for (const edgeKey of incomingEdges) {
        if (!graph.hasEdge(edgeKey)) {
          continue;
        }
        const isActive = graph.getEdgeAttribute(edgeKey, "active") ?? true;
        if (isActive === false) {
          continue;
        }
        count += 1;
      }

      const outgoingEdges = graph.outEdges(nodeId) ?? [];
      for (const edgeKey of outgoingEdges) {
        if (!graph.hasEdge(edgeKey)) {
          continue;
        }
        const isActive = graph.getEdgeAttribute(edgeKey, "active") ?? true;
        if (isActive === false) {
          continue;
        }
        count += 1;
      }

      graph.setNodeAttribute(nodeId, "edgeCount", count);
    },
    [brain]
  );

  useEffect(() => {
    const graph = brain.graph;
    graph.forEachNode((nodeId) => {
      updateNodeEdgeCount(nodeId);
    });
  }, [brain, updateNodeEdgeCount]);

  useGraphEvents({
    nodeAdded: ({ key }) => {
      const nodeId = String(key);
      updateNodeEdgeCount(nodeId);
    },
    edgeAdded: ({ source, target }) => {
      const sourceId = String(source);
      const targetId = String(target);
      updateNodeEdgeCount(sourceId);
      updateNodeEdgeCount(targetId);
    },
    edgeDropped: ({ source, target }) => {
      const sourceId = String(source);
      const targetId = String(target);
      updateNodeEdgeCount(sourceId);
      updateNodeEdgeCount(targetId);
    },
    edgeAttributesUpdated: ({ key, attributes }) => {
      if (attributes && typeof attributes.active === "boolean") {
        const graph = brain.graph;
        if (graph.hasEdge(key)) {
          const extremities = graph.extremities(key);
          if (extremities && extremities.length === 2) {
            const sourceId = String(extremities[0]);
            const targetId = String(extremities[1]);
            updateNodeEdgeCount(sourceId);
            updateNodeEdgeCount(targetId);
          }
        }
      }
    },
  });
};

