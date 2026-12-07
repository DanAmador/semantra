import { applyFoldOverlay, syncFoldLinks } from "./foldOverlay";
import { beginArrivals, startsArriving } from "./projectionArrivals";
import {
  canProjectEdge,
  commitProjectionState,
  commitStructuralProjectionChange,
  createLinkMap,
  createNodeMap,
  createProjectionLink,
  isProjectionEntityActive,
  upsertProjectionLink,
} from "./projectionMutationUtils";
import type { GraphProjectionContext } from "./projectionTypes";

export const syncGraphProjectionRef = ({
  brain,
  projectionRef,
  updateProjectionState,
  removalFades,
  arrivals,
}: GraphProjectionContext) => {
  const graph = brain.graph;
  const nodeById = createNodeMap(projectionRef);
  const nodeIdsInProjection = new Set(nodeById.keys());
  const arriving: string[] = [];
  let structureChanged = false;

  graph.forEachNode((nodeId, attributes) => {
    const normalizedNodeId = String(nodeId);
    if (nodeIdsInProjection.has(normalizedNodeId) || !isProjectionEntityActive(attributes)) {
      return;
    }

    const nextNode = { ...attributes, id: normalizedNodeId };
    projectionRef.current.nodes.push(nextNode);
    nodeById.set(normalizedNodeId, nextNode);
    // Back while its removal ghost fades (#75): the ghost ends and the node shows at once.
    if (startsArriving({ removalFades }, normalizedNodeId)) arriving.push(normalizedNodeId);
    removalFades?.cancelNode(normalizedNodeId);
    structureChanged = true;
  });

  if (!structureChanged) {
    // No node joined, but a hub back in the projection needs its fold links back.
    applyFoldOverlay({ brain, projectionRef, updateProjectionState });
    return;
  }

  const linkMap = createLinkMap(projectionRef);
  graph.forEachEdge((edgeKey, edgeAttributes, source, target) => {
    const sourceId = String(source);
    const targetId = String(target);

    if (!canProjectEdge({ nodeById, sourceId, targetId, edgeAttributes })) return;

    const nextLink = createProjectionLink(edgeAttributes, sourceId, targetId, String(edgeKey));
    structureChanged =
      upsertProjectionLink({ projectionRef, linkMap, nextLink }) || structureChanged;
  });

  syncFoldLinks(brain, projectionRef);
  beginArrivals({ brain, projectionRef, arrivals }, arriving);
  commitStructuralProjectionChange({ brain, projectionRef, updateProjectionState });
};

export const initialGraphProjectionSync = ({
  brain,
  projectionRef,
  setGraphProjection,
  removalFades,
  arrivals,
}: GraphProjectionContext) => {
  const graph = brain.graph;
  const nodeById = createNodeMap(projectionRef);
  const nodeIdsInProjection = new Set(nodeById.keys());
  const arriving: string[] = [];
  let structureChanged = false;

  graph.forEachNode((nodeId, attributes) => {
    const normalizedNodeId = String(nodeId);
    if (nodeIdsInProjection.has(normalizedNodeId) || !isProjectionEntityActive(attributes)) {
      return;
    }

    const nextNode = { ...attributes, id: normalizedNodeId };
    projectionRef.current.nodes.push(nextNode);
    nodeById.set(normalizedNodeId, nextNode);
    if (startsArriving({ removalFades }, normalizedNodeId)) arriving.push(normalizedNodeId);
    removalFades?.cancelNode(normalizedNodeId);
    structureChanged = true;
  });

  const nodesJoined = structureChanged;
  if (nodesJoined) {
    const linkMap = createLinkMap(projectionRef);
    graph.forEachEdge((edgeKey, edgeAttributes, source, target) => {
      const sourceId = String(source);
      const targetId = String(target);

      if (!canProjectEdge({ nodeById, sourceId, targetId, edgeAttributes })) return;

      const nextLink = createProjectionLink(edgeAttributes, sourceId, targetId, String(edgeKey));
      structureChanged =
        upsertProjectionLink({ projectionRef, linkMap, nextLink }) || structureChanged;
    });
  }

  // A resync that joins no node still re-applies the fold links the plan wants.
  const foldChanged = syncFoldLinks(brain, projectionRef);
  if (!nodesJoined && !foldChanged) return;

  beginArrivals({ brain, projectionRef, arrivals }, arriving);
  projectionRef.current.structureVersion += 1;
  projectionRef.current.topologyVersion = brain.topologyVersion;
  commitProjectionState({ brain, projectionRef, setGraphProjection });
};

export const handleCleared = ({
  brain,
  projectionRef,
  setGraphProjection,
  removalFades,
  arrivals,
}: GraphProjectionContext) => {
  // A cleared Scene goes at once: nothing fades (#75), and nothing is left arriving.
  removalFades?.clear();
  arrivals?.clear();
  const hasStructure =
    projectionRef.current.nodes.length > 0 || projectionRef.current.links.length > 0;

  projectionRef.current.nodes = [];
  projectionRef.current.links = [];

  if (hasStructure) {
    projectionRef.current.structureVersion += 1;
    projectionRef.current.topologyVersion = brain.topologyVersion;
  }

  commitProjectionState({ brain, projectionRef, setGraphProjection });
};
