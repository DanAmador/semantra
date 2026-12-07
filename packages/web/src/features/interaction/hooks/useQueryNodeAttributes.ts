import { useState, useCallback, useEffect } from "react";

import { useGraphEvents } from "@/entities/brain/store";
import { areNodesPinned, pinNodes, unpinNodes } from "@/features/interaction/lib/pinNodes";

export function useQueryNodeAttributes(nodeIds: string[]) {

  const getPinnedState = useCallback(() => {
    if (nodeIds.length === 0) return false;
    return areNodesPinned(nodeIds);
  }, [nodeIds]);

  const [isPinned, setIsPinned] = useState(getPinnedState);

  useEffect(() => {
    setIsPinned(getPinnedState());
  }, [nodeIds, getPinnedState]);

  useGraphEvents({
    nodeAttributesUpdated: (payload) => {
      const updatedNodeId = String(payload.key);
      if (nodeIds.includes(updatedNodeId) && payload.attributes && "isPinned" in payload.attributes) {
        setIsPinned(getPinnedState());
      }
    },
  });

  const togglePin = useCallback(() => {
    const nextState = !isPinned;
    if (nextState) pinNodes(nodeIds);
    else unpinNodes(nodeIds);
    setIsPinned(nextState);
  }, [nodeIds, isPinned]);

  return {
    isPinned,
    togglePin,
  };
}
