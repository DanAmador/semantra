import type { GroupingGraphInput, GroupingLinkInput, GroupingNodeInput } from "./groupingGraphInput";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { graphFactDefinitions, graphFactEntry } from "@/features/graph-facts/graphFacts";

/**
 * The brain's graph as plain Grouping input: every node (hidden ones too, so hiding a kind
 * never regroups the rest) with its label, kind, properties and Dataset, and every link with
 * its relation, and the Graph facts there are (#216), by name only: none is worked out here.
 * Callers cache it per topology version (`activeGroupings.ts`).
 */
export const groupingGraphInputOf = (brain: GraphologyBrain): GroupingGraphInput => {
  const nodes: GroupingNodeInput[] = [];
  brain.graph.forEachNode((id, attrs) => {
    nodes.push({
      id,
      label: attrs.label ?? null,
      type: attrs.type ?? null,
      properties: attrs.properties ?? null,
      // The Dataset is on the properties; the node's own `sourceId` names the query result.
      sourceId: (attrs.properties?.sourceId as string | undefined) ?? attrs.sourceId ?? null,
      attributes: attrs as unknown as Readonly<Record<string, unknown>>,
    });
  });
  const links: GroupingLinkInput[] = [];
  brain.graph.forEachEdge((_key, attrs, source, target) => {
    links.push({ source, target, type: attrs.type ?? null });
  });
  return { nodes, links, ...(nodes.length > 0 ? { facts: graphFactDefinitions().map(graphFactEntry) } : {}) };
};
