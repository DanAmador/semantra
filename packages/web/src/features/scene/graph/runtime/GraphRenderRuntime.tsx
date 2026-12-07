import { createContext, useContext, type ReactNode, type MutableRefObject } from "react";
import type { InstancedMesh } from "three";

import type {
  EdgeGeometryApi,
  NodeGeometryApi,
} from "@/features/scene/graph/view/Graph/Coordinator/types";
import type { NodeGpuPool } from "@/features/scene/graph/view/Graph/Nodes/NodeGpuPool";
import type { NodeStats, NodeStatsLimits } from "@/shared/types/graphData";

export interface GraphRenderRuntime {
  meshRef: MutableRefObject<InstancedMesh | null>;
  nodeGpuPoolRef: MutableRefObject<NodeGpuPool>;
  nodeApiRef: MutableRefObject<NodeGeometryApi | null>;
  edgeApiRef: MutableRefObject<EdgeGeometryApi | null>;
  nodePositionVersionRef: MutableRefObject<number>;
  latestSimulationPositionsRef: MutableRefObject<Float32Array | null>;
  latestSimulationGenerationRef: MutableRefObject<number>;
  latestSimulationSequenceRef: MutableRefObject<number>;
  latestRenderPositionsRef: MutableRefObject<Float32Array | null>;
  latestRenderSequenceRef: MutableRefObject<number>;
  nodeStatsRef: MutableRefObject<NodeStats>;
  nodeStatsLimitsRef: MutableRefObject<NodeStatsLimits>;
}

const GraphRenderRuntimeContext = createContext<GraphRenderRuntime | null>(null);

export const GraphRenderRuntimeProvider = ({
  value,
  children,
}: {
  value: GraphRenderRuntime;
  children: ReactNode;
}) => (
  <GraphRenderRuntimeContext.Provider value={value}>
    {children}
  </GraphRenderRuntimeContext.Provider>
);

export const useGraphRenderRuntime = () => {
  const context = useContext(GraphRenderRuntimeContext);
  if (!context) {
    throw new Error(
      "useGraphRenderRuntime must be used within a GraphRenderRuntimeProvider"
    );
  }
  return context;
};
