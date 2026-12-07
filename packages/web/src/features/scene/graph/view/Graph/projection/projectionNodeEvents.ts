import { reconcileAttributeUpdates } from "./projectionAttributeBatch";
import {
  appendIncidentEdgesForNode,
  commitStructuralProjectionChange,
  createNodeMap,
  isProjectionEntityActive,
  removeNodeAndIncidentLinks,
} from "./projectionMutationUtils";
import type { GraphProjectionContext } from "./projectionTypes";

import type {
  BrainNodeAttributes,
} from "@/entities/brain/model/graphologyBrain";
import type {
  NodeAddedPayload,
  NodeAttributesUpdatedPayload,
  NodeDroppedPayload,
} from "@/entities/brain/store";


export const handleNodeAdded = (
  { brain, projectionRef, updateProjectionState }: GraphProjectionContext,
  payload: NodeAddedPayload
) => {
  const nodeId = String(payload.key);
  const nodeById = createNodeMap(projectionRef);
  const existing = nodeById.get(nodeId);
  let structureChanged = false;

  if (!isProjectionEntityActive(payload.attributes)) {
    structureChanged = removeNodeAndIncidentLinks(projectionRef, nodeId);
    if (structureChanged) {
      commitStructuralProjectionChange({ brain, projectionRef, updateProjectionState });
    }
    return;
  }

  if (existing) {
    Object.assign(existing, payload.attributes);
  } else {
    const nextNode = {
      ...(payload.attributes as BrainNodeAttributes),
      id: nodeId,
    } as BrainNodeAttributes;
    projectionRef.current.nodes.push(nextNode);
    nodeById.set(nodeId, nextNode);
    structureChanged = true;
  }

  structureChanged =
    appendIncidentEdgesForNode({
      brain,
      projectionRef,
      nodeById,
      nodeId,
    }) || structureChanged;

  if (structureChanged) {
    commitStructuralProjectionChange({ brain, projectionRef, updateProjectionState });
  }
};

export const handleNodeDropped = (
  { brain, projectionRef, updateProjectionState }: GraphProjectionContext,
  payload: NodeDroppedPayload
) => {
  const structureChanged = removeNodeAndIncidentLinks(
    projectionRef,
    String(payload.key)
  );

  if (!structureChanged) return;

  commitStructuralProjectionChange({ brain, projectionRef, updateProjectionState });
};

// Only these attributes change projection *membership* (node/incident-edges entering or
// leaving); cosmetic flags are applied downstream by AttributeAccumulator -> GPU. `active`
// also lives in core's topology-metric-silent PAINT_ATTRIBUTE_KEYS: that's not a
// contradiction, it answers a different question (render membership vs. derived-metric
// validity). Invariant pinned in projectionStructuralAttrs.invariant.test.ts.
export const STRUCTURAL_ATTRS = new Set<string>(["active", "isCollapsed"]);

/**
 * The attributes an update changed. The payload's `attributes` is the node's FULL attribute
 * set (so `active` is always in it); `name` (set, remove) or `data` (merge) says what changed.
 * A replace or update names nothing, so every key counts.
 */
const changedAttributeKeys = (payload: NodeAttributesUpdatedPayload): string[] => {
  switch (payload.type) {
    case "set":
    case "remove":
      return [String(payload.name)];
    case "merge":
      return Object.keys(payload.data ?? {});
    case "replace":
    case "update":
      return Object.keys(payload.attributes ?? {});
  }
};

/** Whether an update changed a structural attribute (`changedAttributeKeys`). */
export const touchesProjectionStructure = (payload: NodeAttributesUpdatedPayload): boolean =>
  changedAttributeKeys(payload).some((key) => STRUCTURAL_ATTRS.has(key));

/** One node's update, applied now (the hook batches them per frame instead). */
export const handleNodeAttributesUpdated = (
  context: GraphProjectionContext,
  payload: NodeAttributesUpdatedPayload
) => {
  // Cosmetic-only updates are handled by the AttributeAccumulator → GPU path.
  if (!touchesProjectionStructure(payload)) return;
  reconcileAttributeUpdates(context, new Set([String(payload.key)]), new Set());
};
