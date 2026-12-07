import { isFoldLinkId, type FoldLinkPlan, type FoldPlan } from "./foldPlan";
import { foldPlanOf } from "./foldPlanStore";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";

/**
 * What a hover needs of a link the brain may not hold (ticket semantra/supernodes/045): a fold
 * link is no brain edge, so its ends and its counts come from the plan the derivation published.
 */

const byId = new WeakMap<FoldPlan, Map<string, FoldLinkPlan>>();

/** The fold link with this id in the brain's plan now, or null. */
export const foldLinkById = (brain: GraphologyBrain, id: string): FoldLinkPlan | null => {
  if (!isFoldLinkId(id)) return null;
  const plan = foldPlanOf(brain);
  let index = byId.get(plan);
  if (!index) {
    index = new Map(plan.links.map((link) => [link.id, link]));
    byId.set(plan, index);
  }
  return index.get(id) ?? null;
};

/**
 * The two node ids a link joins: a fold link's from the plan, any other link's from the brain.
 * Null for a link that is gone (a hover can outlive a topology change by a frame).
 */
export const edgeEndsOf = (brain: GraphologyBrain, key: string): [string, string] | null => {
  if (isFoldLinkId(key)) {
    const link = foldLinkById(brain, key);
    return link ? [link.source, link.target] : null;
  }
  try {
    const attrs = brain.graph.getEdgeAttributes(key) as unknown as Record<string, unknown>;
    const [source, target] = brain.graph.extremities(key);
    return [String((attrs.source as string | undefined) ?? source), String((attrs.target as string | undefined) ?? target)];
  } catch {
    return null;
  }
};
