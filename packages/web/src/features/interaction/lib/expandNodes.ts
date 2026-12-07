import type {
  BrainNodeAttributes,
  GraphologyBrain,
} from "@/entities/brain/model/graphologyBrain";
import {
  connectorForNode,
  isConnectorNodeExpansionLoaded,
} from "@/entities/query/lib/connectorRuntime";
import { expandNode, isNodeFolded } from "@/features/interaction/lib/collapseNode";

/**
 * Node ids that can be remote-expanded right now: owned by a connector that
 * supports `nodeExpand` and whose neighbours are not already loaded. Sorted and
 * pure, the read model behind the "Expand selected" affordance.
 */
export const findExpandableNodeIds = (
  brain: GraphologyBrain,
  nodeIds: Iterable<string>
): string[] => {
  const graph = brain.graph;
  const out: string[] = [];
  for (const nodeId of nodeIds) {
    if (!graph.hasNode(nodeId)) continue;
    const connector = connectorForNode(brain, nodeId);
    if (!connector?.nodeExpand) continue;
    if (isConnectorNodeExpansionLoaded(brain, nodeId)) continue;
    out.push(nodeId);
  }
  return out.sort();
};

const nodeSourceId = (brain: GraphologyBrain, nodeId: string): string => {
  const attrs = brain.graph.getNodeAttributes(nodeId) as BrainNodeAttributes | undefined;
  return (attrs?.properties?.sourceId as string | undefined) ?? attrs?.sourceId ?? "";
};

/**
 * Kick off a remote expand for every expandable node in `nodeIds`, synchronously
 * and without awaiting between them, so the shared expand loader bins their WDQS
 * calls into a single `VALUES ?item {…}` request. Each node still runs its own
 * NamedQuery (materialization, provenance, `isExpanded`); only the network is
 * coalesced. Returns the ids it kicked off. The node menu, the Inspector and E all expand through it.
 */
export const expandNodesBatched = (
  brain: GraphologyBrain,
  nodeIds: Iterable<string>
): string[] => {
  const expandable = findExpandableNodeIds(brain, nodeIds);
  for (const nodeId of expandable) {
    // A fold left on it while its graph was out of the Scene (an opened file, 067) is lifted
    // first, so what comes back shows.
    if (isNodeFolded(brain, nodeId)) expandNode(brain, nodeId);
    connectorForNode(brain, nodeId)?.nodeExpand?.expand({
      nodeId,
      sourceId: nodeSourceId(brain, nodeId),
    });
  }
  return expandable;
};
