import type { GraphProjectionContext, GraphProjectionRef } from "./projectionTypes";

import { prepareDirectionalLinks, resolveLinkKey } from "@/entities/brain/lib/forceGraph";
import type {
  BrainLinkAttributes,
  BrainNodeAttributes,
  GraphologyBrain,
} from "@/entities/brain/model/graphologyBrain";
import type { GraphProjection } from "@/shared/types/graphData";


export const isProjectionEntityActive = (attributes?: { active?: boolean }) =>
  (attributes?.active as boolean | undefined) ?? true;

const createProjectionState = (
  projection: GraphProjection<BrainNodeAttributes, BrainLinkAttributes>
): GraphProjection<BrainNodeAttributes, BrainLinkAttributes> => ({
  nodes: [...projection.nodes],
  links: prepareDirectionalLinks(projection.links),
  structureVersion: projection.structureVersion,
  topologyVersion: projection.topologyVersion,
});

export const createNodeMap = (projectionRef: GraphProjectionRef) =>
  new Map(projectionRef.current.nodes.map((node) => [String(node.id), node]));

export const createLinkMap = (projectionRef: GraphProjectionRef) =>
  new Map(
    projectionRef.current.links.map((link) => [resolveLinkKey(link), link])
  );

export const createProjectionLink = (
  edgeAttributes: BrainLinkAttributes,
  sourceId: string,
  targetId: string,
  edgeKey: string
) =>
  ({
    ...edgeAttributes,
    source: sourceId,
    target: targetId,
    id: edgeKey,
  }) as BrainLinkAttributes;

export const canProjectEdge = ({
  nodeById,
  sourceId,
  targetId,
  edgeAttributes,
}: {
  nodeById: Map<string, BrainNodeAttributes>;
  sourceId: string;
  targetId: string;
  edgeAttributes: { active?: boolean };
}) => {
  const sourceNode = nodeById.get(sourceId);
  const targetNode = nodeById.get(targetId);

  if (!sourceNode || !targetNode) {
    return false;
  }

  return (
    isProjectionEntityActive(sourceNode) &&
    isProjectionEntityActive(targetNode) &&
    isProjectionEntityActive(edgeAttributes)
  );
};

export const upsertProjectionLink = ({
  projectionRef,
  linkMap,
  nextLink,
}: {
  projectionRef: GraphProjectionRef;
  linkMap: Map<string, BrainLinkAttributes>;
  nextLink: BrainLinkAttributes;
}) => {
  const linkKey = resolveLinkKey(nextLink);
  const existing = linkMap.get(linkKey);

  if (existing) {
    Object.assign(existing, nextLink);
    return false;
  }

  projectionRef.current.links.push(nextLink);
  linkMap.set(linkKey, nextLink);
  return true;
};

export const appendIncidentEdgesForNode = ({
  brain,
  projectionRef,
  nodeById,
  nodeId,
  linkMap = createLinkMap(projectionRef),
}: {
  brain: GraphologyBrain;
  projectionRef: GraphProjectionRef;
  nodeById: Map<string, BrainNodeAttributes>;
  nodeId: string;
  /** Shared across a batch, so a burst builds it once (`projectionAttributeBatch.ts`). */
  linkMap?: Map<string, BrainLinkAttributes>;
}) => {
  let structureChanged = false;

  // O(degree): only the edges incident to this node, not a whole-graph scan.
  for (const edgeKey of brain.graph.edges(nodeId)) {
    const [source, target] = brain.graph.extremities(edgeKey);
    const sourceId = String(source);
    const targetId = String(target);

    const edgeAttributes = brain.graph.getEdgeAttributes(edgeKey);
    if (!edgeAttributes) {
      continue;
    }

    if (
      !canProjectEdge({
        nodeById,
        sourceId,
        targetId,
        edgeAttributes,
      })
    ) {
      continue;
    }

    const nextLink = createProjectionLink(
      edgeAttributes as BrainLinkAttributes,
      sourceId,
      targetId,
      String(edgeKey)
    );

    structureChanged =
      upsertProjectionLink({
        projectionRef,
        linkMap,
        nextLink,
      }) || structureChanged;
  }

  return structureChanged;
};

export const removeNodeAndIncidentLinks = (
  projectionRef: GraphProjectionRef,
  nodeId: string
) => {
  const previousNodeCount = projectionRef.current.nodes.length;
  const previousLinkCount = projectionRef.current.links.length;

  projectionRef.current.nodes = projectionRef.current.nodes.filter(
    (node) => String(node.id) !== nodeId
  );
  projectionRef.current.links = projectionRef.current.links.filter((link) => {
    const sourceId = String(link.source);
    const targetId = String(link.target);
    return sourceId !== nodeId && targetId !== nodeId;
  });

  return (
    projectionRef.current.nodes.length !== previousNodeCount ||
    projectionRef.current.links.length !== previousLinkCount
  );
};

export const removeProjectionLink = (
  projectionRef: GraphProjectionRef,
  edgeKey: string
) => {
  const previousLength = projectionRef.current.links.length;
  projectionRef.current.links = projectionRef.current.links.filter(
    (link) => resolveLinkKey(link) !== edgeKey
  );
  return projectionRef.current.links.length !== previousLength;
};

export const commitProjectionState = ({
  brain,
  projectionRef,
  setGraphProjection,
}: Pick<GraphProjectionContext, "brain" | "projectionRef" | "setGraphProjection">) => {
  assertTopologyVersionSynced(brain, projectionRef);
  setGraphProjection(createProjectionState(projectionRef.current));
};

// Dev-only invariant: projection.topologyVersion is a derived stamp of brain.topologyVersion,
// so a mismatch means some code path bumped it independently instead of stamping from brain.
export const assertTopologyVersionSynced = (
  brain: GraphProjectionContext["brain"],
  projectionRef: GraphProjectionContext["projectionRef"]
) => {
  if (!import.meta.env.DEV) return;
  if (projectionRef.current.topologyVersion !== brain.topologyVersion) {
    console.error(
      "[projection] topologyVersion desynced from brain.topologyVersion",
      {
        projectionTopologyVersion: projectionRef.current.topologyVersion,
        brainTopologyVersion: brain.topologyVersion,
      }
    );
  }
};

// structureVersion is projection-local render/membership bookkeeping, always bumped here.
// topologyVersion is derived from brain.topologyVersion rather than incremented independently.
export const commitStructuralProjectionChange = (
  { brain, projectionRef, updateProjectionState }: Pick<
    GraphProjectionContext,
    "brain" | "projectionRef" | "updateProjectionState"
  >
) => {
  projectionRef.current.structureVersion += 1;
  projectionRef.current.topologyVersion = brain.topologyVersion;
  updateProjectionState();
};
