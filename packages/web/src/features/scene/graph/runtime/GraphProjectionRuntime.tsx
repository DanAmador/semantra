import { createContext, useContext, type ReactNode, type MutableRefObject } from "react";

import type {
  BrainLinkAttributes,
  BrainNodeAttributes,
} from "@/entities/brain/model/graphologyBrain";
import type { SimulationNode } from "@/features/scene/graph/simulation/state";
import type { ArrivalSprings } from "@/features/scene/graph/view/Graph/projection/arrivalSprings";
import type { RemovalFades } from "@/features/scene/graph/view/Graph/projection/removalFades";
import type { GraphProjection } from "@/shared/types/graphData";

export interface GraphProjectionRuntime {
  projectionRef: MutableRefObject<
    GraphProjection<BrainNodeAttributes, BrainLinkAttributes>
  >;
  nodeLookupRef: MutableRefObject<Map<string, SimulationNode>>;
  renderedEdgeTopologyVersionRef: MutableRefObject<number>;
  simulationTopologyVersionRef: MutableRefObject<number>;
  /** What the projection's removal passes left fading (#75). Absent (harnesses), removals land at once. */
  removalFades?: RemovalFades;
  /** What the projection's passes brought in, easing in. Absent (harnesses), nodes land at once. */
  arrivals?: ArrivalSprings;
}

const GraphProjectionRuntimeContext = createContext<GraphProjectionRuntime | null>(null);

export const GraphProjectionRuntimeProvider = ({
  value,
  children,
}: {
  value: GraphProjectionRuntime;
  children: ReactNode;
}) => (
  <GraphProjectionRuntimeContext.Provider value={value}>
    {children}
  </GraphProjectionRuntimeContext.Provider>
);

export const useGraphProjectionRuntime = () => {
  const context = useContext(GraphProjectionRuntimeContext);
  if (!context) {
    throw new Error(
      "useGraphProjectionRuntime must be used within a GraphProjectionRuntimeProvider"
    );
  }
  return context;
};
