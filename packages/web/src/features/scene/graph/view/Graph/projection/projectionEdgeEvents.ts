import { reconcileAttributeUpdates } from "./projectionAttributeBatch";
import { commitStructuralProjectionChange, removeProjectionLink } from "./projectionMutationUtils";
import type { GraphProjectionContext } from "./projectionTypes";

import type {
  EdgeAttributesUpdatedPayload,
  EdgeDroppedPayload,
} from "@/entities/brain/store";


export const handleEdgeDropped = (
  { brain, projectionRef, updateProjectionState }: GraphProjectionContext,
  payload: EdgeDroppedPayload
) => {
  const structureChanged = removeProjectionLink(projectionRef, String(payload.key));
  if (!structureChanged) return;
  commitStructuralProjectionChange({ brain, projectionRef, updateProjectionState });
};

/** One edge's update, applied now (the hook batches them per frame instead). */
export const handleEdgeAttributesUpdated = (
  context: GraphProjectionContext,
  payload: EdgeAttributesUpdatedPayload
) => {
  reconcileAttributeUpdates(context, new Set(), new Set([String(payload.key)]));
};
