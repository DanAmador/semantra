import { foldPlanOf } from "./foldPlanStore";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";

/**
 * The nodes shown next to a node: its neighbours in the brain, each member of a folded Group
 * standing as its hub, and a hub reaching through every member it holds. Arrow-key walking and
 * the fly-to framing read it, so a hidden member (found by search, say) lands on its hub and a
 * hub's neighbours are the other hubs and nodes its fold links reach. With no fold it is the
 * brain's own neighbours.
 */
export const foldNeighbours = (brain: GraphologyBrain, nodeId: string): string[] => {
  const { graph } = brain;
  const plan = foldPlanOf(brain);
  if (plan.hubOf.size === 0) return graph.hasNode(nodeId) ? graph.neighbors(nodeId) : [];
  const shownOf = (id: string) => plan.hubOf.get(id) ?? id;
  const unit = shownOf(nodeId);
  const out = new Set<string>();
  for (const member of plan.hubs.get(unit)?.members ?? [unit]) {
    if (!graph.hasNode(member)) continue;
    for (const neighbour of graph.neighbors(member)) {
      const shown = shownOf(neighbour);
      if (shown !== unit) out.add(shown);
    }
  }
  return [...out];
};

/** The node standing for a node on screen: its hub when it hides behind one, else itself. */
export const shownNodeFor = (brain: GraphologyBrain, nodeId: string): string =>
  foldPlanOf(brain).hubOf.get(nodeId) ?? nodeId;
