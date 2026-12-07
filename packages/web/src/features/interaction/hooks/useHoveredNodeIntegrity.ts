import {
  useGraphEvents,
  useGraphStore,
  useHoverStore,
  type StructuralChangePayload,
} from "@/entities/brain/store";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";

export const isHoveredNodeRenderable = (
  hoveredNodeId: string,
  getNodeAttributes: (nodeId: string) => { active?: boolean; isCollapsed?: boolean } | undefined
) => {
  const attrs = getNodeAttributes(hoveredNodeId);
  if (!attrs) {
    return false;
  }
  if (attrs.active === false) {
    return false;
  }
  return attrs.isCollapsed !== true;
};

export const shouldClearHoveredNode = (
  payload: StructuralChangePayload,
  hoveredNodeIds: ReadonlySet<string>,
  isNodeRenderable: (nodeId: string) => boolean
): boolean => {
  if (hoveredNodeIds.size === 0) return false;
  if (payload.type === "cleared") return true;
  if (payload.entityType !== "node") return false;

  for (const hoveredNodeId of hoveredNodeIds) {
    if (!isNodeRenderable(hoveredNodeId)) {
      return true;
    }
  }

  return false;
};

export const useHoveredNodeIntegrity = () => {
  const dispatchIntent = useInteractionHubStore((state) => state.dispatchIntent);

  useGraphEvents({
    structuralChange: (payload) => {
      if (
        payload.type !== "nodeDropped" &&
        payload.type !== "activeChanged" &&
        payload.type !== "collapsedChanged" &&
        payload.type !== "cleared"
      ) {
        return;
      }

      const hoveredNodeIds = useHoverStore.getState().hoveredNodeIds;
      const graph = useGraphStore.getState().brain.graph;
      if (
        !shouldClearHoveredNode(payload, hoveredNodeIds, (nodeId) =>
          isHoveredNodeRenderable(nodeId, (targetNodeId) =>
            graph.hasNode(targetNodeId)
              ? (graph.getNodeAttributes(targetNodeId) as {
                  active?: boolean;
                  isCollapsed?: boolean;
                })
              : undefined
          )
        )
      ) {
        return;
      }

      dispatchIntent({
        type: "hoverEnd",
        target: { type: "node", id: null },
      });
    },
  });
};
