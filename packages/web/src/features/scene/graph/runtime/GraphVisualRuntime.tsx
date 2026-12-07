import { createContext, useContext, type ReactNode, type MutableRefObject } from "react";
import type { Group } from "three";

import type { AttributeAccumulator } from "@/features/scene/graph/view/Graph/Coordinator/AttributeAccumulator";

export interface GraphVisualRuntime {
  nodeObjectsRef: MutableRefObject<Map<string, Group>>;
  nodeScalesRef: MutableRefObject<Map<string, number>>;
  accumulatorRef: MutableRefObject<AttributeAccumulator>;
}

const GraphVisualRuntimeContext = createContext<GraphVisualRuntime | null>(null);

export const GraphVisualRuntimeProvider = ({
  value,
  children,
}: {
  value: GraphVisualRuntime;
  children: ReactNode;
}) => (
  <GraphVisualRuntimeContext.Provider value={value}>
    {children}
  </GraphVisualRuntimeContext.Provider>
);

export const useGraphVisualRuntime = () => {
  const context = useContext(GraphVisualRuntimeContext);
  if (!context) {
    throw new Error(
      "useGraphVisualRuntime must be used within a GraphVisualRuntimeProvider"
    );
  }
  return context;
};
