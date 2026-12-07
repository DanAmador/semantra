import { syncFoldLinks } from "./foldOverlay";
import { beginArrivals, startsArriving } from "./projectionArrivals";
import {
  appendIncidentEdgesForNode,
  canProjectEdge,
  commitStructuralProjectionChange,
  createLinkMap,
  createNodeMap,
  createProjectionLink,
  isProjectionEntityActive,
  upsertProjectionLink,
} from "./projectionMutationUtils";
import type { GraphProjectionContext } from "./projectionTypes";

import { resolveLinkKey } from "@/entities/brain/lib/forceGraph";
import type { BrainLinkAttributes, BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain";

/**
 * Attribute updates to the projection, a batch at a time. A hide writes one event per edge (and
 * a node's own `active` or `isCollapsed` one per node); reading the whole projection for each
 * made a mass hide quadratic (a 5k-part model folding its parts froze the tab). One pass here
 * builds the node and link maps once, takes every node that left out with one filter, updates or
 * adds the touched links, and commits once.
 *
 * - `nodeIds`: nodes whose `active`/`isCollapsed` changed. An inactive or missing node leaves with
 *   its incident links; an active one joins (or is refreshed) with its incident links.
 * - `edgeKeys`: edges whose attributes changed. A projected link takes the edge's attributes in
 *   place (an inactive one stays, so the simulation filters it by its flag); a missing edge leaves;
 *   an unprojected edge joins when it and both ends are active.
 *
 * Everything one pass takes out fades as one batch of ghosts (#75, `removalFades.ts`), and a node
 * that joins ends its own ghost.
 */
export const reconcileAttributeUpdates = (
  { brain, projectionRef, updateProjectionState, removalFades, arrivals }: GraphProjectionContext,
  nodeIds: ReadonlySet<string>,
  edgeKeys: ReadonlySet<string>
): void => {
  if (nodeIds.size === 0 && edgeKeys.size === 0) return;
  const graph = brain.graph;
  const nodeById = createNodeMap(projectionRef);
  let structureChanged = false;

  const leaving = new Set<string>();
  const joined: string[] = [];
  const arriving: string[] = [];
  for (const nodeId of nodeIds) {
    const current = nodeById.get(nodeId);
    const attributes = graph.hasNode(nodeId) ? (graph.getNodeAttributes(nodeId) as BrainNodeAttributes) : undefined;
    if (!attributes || !isProjectionEntityActive(attributes)) {
      if (current) leaving.add(nodeId);
      continue;
    }
    if (current) {
      Object.assign(current, attributes);
    } else {
      const node = { ...attributes, id: nodeId } as BrainNodeAttributes;
      projectionRef.current.nodes.push(node);
      nodeById.set(nodeId, node);
      if (startsArriving({ removalFades }, nodeId)) arriving.push(nodeId);
      removalFades?.cancelNode(nodeId);
      structureChanged = true;
    }
    joined.push(nodeId);
  }

  const removedLinks = new Set<string>();
  for (const edgeKey of edgeKeys) {
    if (!graph.hasEdge(edgeKey)) removedLinks.add(edgeKey);
  }

  if (leaving.size > 0 || removedLinks.size > 0) {
    for (const nodeId of leaving) {
      nodeById.delete(nodeId);
      arrivals?.cancel(nodeId);
    }
    const { nodes, links } = projectionRef.current;
    // The links this pass takes out, collected only when they would fade.
    const departedLinks: BrainLinkAttributes[] | null = removalFades?.isOn() ? [] : null;
    projectionRef.current.nodes = nodes.filter((node) => !leaving.has(String(node.id)));
    projectionRef.current.links = links.filter((link) => {
      const stays =
        !removedLinks.has(resolveLinkKey(link)) &&
        !leaving.has(String(link.source)) &&
        !leaving.has(String(link.target));
      if (!stays) departedLinks?.push(link);
      return stays;
    });
    structureChanged ||=
      projectionRef.current.nodes.length !== nodes.length || projectionRef.current.links.length !== links.length;
    if (departedLinks) removalFades?.begin(leaving, departedLinks);
  }

  const linkMap = createLinkMap(projectionRef);
  for (const edgeKey of edgeKeys) {
    if (removedLinks.has(edgeKey)) continue;
    const extremities = graph.extremities(edgeKey);
    if (!extremities || extremities.length !== 2) continue;
    const sourceId = String(extremities[0]);
    const targetId = String(extremities[1]);
    const edgeAttributes = graph.getEdgeAttributes(edgeKey) as BrainLinkAttributes;
    const nextLink = createProjectionLink(edgeAttributes, sourceId, targetId, edgeKey);
    const current = linkMap.get(edgeKey);
    if (current) {
      Object.assign(current, nextLink);
      continue;
    }
    if (!canProjectEdge({ nodeById, sourceId, targetId, edgeAttributes })) continue;
    structureChanged = upsertProjectionLink({ projectionRef, linkMap, nextLink }) || structureChanged;
  }

  for (const nodeId of joined) {
    structureChanged = appendIncidentEdgesForNode({ brain, projectionRef, nodeById, nodeId, linkMap }) || structureChanged;
  }

  // A hub that left takes its fold links with it, and one that joined needs them back.
  const foldChanged = syncFoldLinks(brain, projectionRef);
  beginArrivals({ brain, projectionRef, arrivals }, arriving);
  if (structureChanged || foldChanged) commitStructuralProjectionChange({ brain, projectionRef, updateProjectionState });
};
