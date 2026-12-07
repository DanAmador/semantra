import { foldPlanOf } from "./foldPlanStore";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";

/**
 * What a folded Group's hub reads (ticket semantra/supernodes/045): its Group's name and how many
 * nodes it holds, `Around main.ts · 12`. A hub is its best-linked member, so its own label would
 * name one node of the twelve; the name of the Group is what the person is looking at.
 */
export const foldHubText = (hub: { label: string; members: readonly unknown[] }): string =>
  `${hub.label} · ${hub.members.length}`;

/** The label text for a hub of the brain's fold now, or null for a node that is no hub. */
export const foldHubLabelOf = (brain: GraphologyBrain, nodeId: string): string | null => {
  const hub = foldPlanOf(brain).hubs.get(nodeId);
  return hub ? foldHubText(hub) : null;
};

/**
 * What to call a node in a sentence about a link: a hub is its Group's name, any other node its
 * own label (else its id). No count: the link's text carries its own.
 */
export const foldNodeName = (brain: GraphologyBrain, nodeId: string): string => {
  const hub = foldPlanOf(brain).hubs.get(nodeId);
  if (hub) return hub.label;
  const { graph } = brain;
  const label = graph.hasNode(nodeId) ? graph.getNodeAttribute(nodeId, "label") : undefined;
  return typeof label === "string" && label.trim() !== "" ? label : nodeId;
};

/** A folded Group's hub as the Inspector and the right-click menu name it (scene-ux 089). */
export interface FoldHubInfo {
  groupId: string;
  /** The Group's name; null when the plan is not published for this brain yet. */
  name: string | null;
  /** Nodes the Group holds (`foldMemberCount`), the hub included. */
  count: number;
}

/** What a node stands for when it is a folded Group's hub, from its fold marks; null for any other node. */
export const foldHubOf = (brain: GraphologyBrain, nodeId: string): FoldHubInfo | null => {
  if (!brain.graph.hasNode(nodeId)) return null;
  const attrs = brain.graph.getNodeAttributes(nodeId);
  const count = attrs?.foldMemberCount;
  if (typeof attrs?.foldGroupId !== "string" || typeof count !== "number" || !(count > 0)) return null;
  return { groupId: attrs.foldGroupId, name: foldPlanOf(brain).hubs.get(nodeId)?.label ?? null, count };
};

/** "63 nodes". */
export const foldNodeCount = (count: number): string => `${count} ${count === 1 ? "node" : "nodes"}`;
