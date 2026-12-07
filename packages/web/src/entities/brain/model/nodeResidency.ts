// Every brain node must be attributable to an enabled NamedQuery, or it's a silent orphan violation.
// Pure and store-free so the residency truth table lives in one place.

// resident = claimed by a settled enabled query; pending = claimed but owner in-flight;
// orphan = in brain with no enabled owner (the violation); absent = not in brain and unclaimed.
export type NodeResidency = "resident" | "pending" | "orphan" | "absent";

// owningQueryIds must already be filtered to ENABLED NamedQueries only.
export interface ResidencyContext {
  inBrain: boolean;
  owningQueryIds: string[];
  anyOwnerPending: boolean;
}

// Pure, no store access; `nodeId` is currently unused (reserved for future per-node policy).
export const classifyResidency = (
  nodeId: string,
  ctx: ResidencyContext
): NodeResidency => {
  void nodeId;
  const hasOwner = ctx.owningQueryIds.length > 0;

  if (!ctx.inBrain) {
    return hasOwner && ctx.anyOwnerPending ? "pending" : "absent";
  }

  if (!hasOwner) return "orphan";

  return ctx.anyOwnerPending ? "pending" : "resident";
};
