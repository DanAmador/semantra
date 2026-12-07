import type {
  BrainLinkAttributes,
  BrainNodeAttributes,
  GraphologyBrain,
} from "@/entities/brain/model/graphologyBrain";
import type { ArrivalSprings } from "@/features/scene/graph/view/Graph/projection/arrivalSprings";
import type { RemovalFades } from "@/features/scene/graph/view/Graph/projection/removalFades";
import type { GraphProjection } from "@/shared/types/graphData";

export interface GraphProjectionRef {
  current: GraphProjection<BrainNodeAttributes, BrainLinkAttributes>;
}

export interface GraphProjectionContext {
  brain: GraphologyBrain;
  projectionRef: GraphProjectionRef;
  updateProjectionState: () => void;
  setGraphProjection: (
    data: GraphProjection<BrainNodeAttributes, BrainLinkAttributes>
  ) => void;
  /** Where a removal pass registers what it took out, to fade as ghosts (#75). */
  removalFades?: RemovalFades;
  /** Where a pass registers the nodes it brought in, to ease in as they arrive. */
  arrivals?: ArrivalSprings;
}
