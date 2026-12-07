import { useState } from "react";

import { useGraphStore } from "@/entities/brain/store";
import { useGraphEvents } from "@/entities/brain/store/useGraphEvents";

/** Whether the scene currently holds any nodes, kept in step with structural changes. */
export const useSceneHasNodes = (): boolean => {
  const brain = useGraphStore((s) => s.brain);
  const [hasNodes, setHasNodes] = useState(() => brain.graph.order > 0);
  useGraphEvents({
    structuralChange: () => setHasNodes(brain.graph.order > 0),
  });
  return hasNodes;
};
