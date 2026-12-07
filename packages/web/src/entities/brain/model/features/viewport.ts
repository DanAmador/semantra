import type { BrainCore } from "@semantra/core";
import { Box3, Vector3 } from "three";


import type { BrainLinkAttributes, BrainNodeAttributes } from "../graphologyBrain.types";

export interface ViewportFeatureAPI {
  getGraphBBox: (
    nodePredicate?: (nodeId: string, attributes: BrainNodeAttributes) => boolean
  ) => Box3 | null;
  getNodeLabel: (nodeId: string) => string | undefined;
  getNodeEdges: (
    nodeIds: string[] | null,
    direction?: "out" | "in"
  ) => Set<string>;
  updateNodeAttributes: (nodeId: string, attributes: Partial<BrainNodeAttributes>) => void;
  updateEdgeAttributes: (edgeKey: string, attributes: Partial<BrainLinkAttributes>) => void;
  // Bulk node paint in ONE graphology pass (one batch event); return the SAME attrs ref for unchanged nodes.
  updateEachNode: (
    updater: (id: string, attrs: BrainNodeAttributes) => BrainNodeAttributes,
    hints: { attributes: (keyof BrainNodeAttributes)[] }
  ) => void;
  // Same batching/same-ref-for-unchanged contract as updateEachNode, for edges.
  updateEachEdge: (
    updater: (id: string, attrs: BrainLinkAttributes) => BrainLinkAttributes,
    hints: { attributes: (keyof BrainLinkAttributes)[] }
  ) => void;
  applyPerNodeEdgeMasks: (inactiveLinkKinds: Set<string>) => void;
}

export function viewportFeature(
  core: BrainCore<BrainNodeAttributes, BrainLinkAttributes>
): ViewportFeatureAPI {
  const getGraphBBox = (
    nodePredicate?: (nodeId: string, attributes: BrainNodeAttributes) => boolean
  ) => {
    const box = new Box3();
    const point = new Vector3();
    let hasPoint = false;

    core.graph.forEachNode((nodeId, attributes) => {
      const nodeAttrs = attributes as BrainNodeAttributes;
      if (nodePredicate && !nodePredicate(nodeId, nodeAttrs)) {
        return;
      }

      const position = nodeAttrs as BrainNodeAttributes & {
        x?: number;
        y?: number;
        z?: number;
      };
      point.set(position.x ?? 0, position.y ?? 0, position.z ?? 0);
      box.expandByPoint(point);
      hasPoint = true;
    });

    if (!hasPoint) return null;

    return box;
  };

  const getNodeLabel = (nodeId: string) => {
    const node = core.graph.getNodeAttributes(nodeId);
    return node?.label;
  };

  const getActiveEdgesForNodes = (nodeIds: string[], direction?: "out" | "in") => {
    const edgeKeys = new Set<string>();

    for (const nodeId of nodeIds) {
      if (!core.graph.hasNode(nodeId)) continue;

      const nodeAttrs = core.graph.getNodeAttributes(nodeId) as BrainNodeAttributes | undefined;
      const nodeIsActive = (nodeAttrs?.active as boolean | undefined) ?? true;
      if (!nodeIsActive) {
        continue;
      }

      const connectedEdges =
        direction === "out"
          ? core.graph.outEdges(nodeId)
          : direction === "in"
            ? core.graph.inEdges(nodeId)
            : core.graph.edges(nodeId);
      for (const edgeKey of connectedEdges) {
        if (!core.graph.hasEdge(edgeKey)) continue;

        const edgeAttrs = core.graph.getEdgeAttributes(edgeKey) as BrainLinkAttributes | undefined;
        const edgeIsActive = (edgeAttrs?.active as boolean | undefined) ?? true;
        if (!edgeIsActive) {
          continue;
        }

        const [sourceId, targetId] = core.graph.extremities(edgeKey);
        const sourceAttrs = core.graph.getNodeAttributes(sourceId) as BrainNodeAttributes | undefined;
        const targetAttrs = core.graph.getNodeAttributes(targetId) as BrainNodeAttributes | undefined;

        const sourceIsActive = (sourceAttrs?.active as boolean | undefined) ?? true;
        const targetIsActive = (targetAttrs?.active as boolean | undefined) ?? true;

        if (sourceIsActive && targetIsActive) {
          edgeKeys.add(edgeKey);
        }
      }
    }

    return edgeKeys;
  };

  const updateNodeAttributes = (
    nodeId: string,
    attributes: Partial<BrainNodeAttributes>
  ) => {
    if (!core.graph.hasNode(nodeId)) return;
    core.mutate.updateNode(nodeId, attributes as Partial<BrainNodeAttributes>);
  };

  const updateEdgeAttributes = (
    edgeKey: string,
    attributes: Partial<BrainLinkAttributes>
  ) => {
    if (!core.graph.hasEdge(edgeKey)) return;
    core.mutate.updateEdge(edgeKey, attributes as Partial<BrainLinkAttributes>);
  };

  const updateEachNode = (
    updater: (id: string, attrs: BrainNodeAttributes) => BrainNodeAttributes,
    hints: { attributes: (keyof BrainNodeAttributes)[] }
  ) => {
    core.mutate.updateEachNode(updater, hints);
  };

  const updateEachEdge = (
    updater: (id: string, attrs: BrainLinkAttributes) => BrainLinkAttributes,
    hints: { attributes: (keyof BrainLinkAttributes)[] }
  ) => {
    core.mutate.updateEachEdge(updater, hints);
  };

  const applyPerNodeEdgeMasks = (inactiveLinkKinds: Set<string>) => {
    // Single batch pass; only edges flipping `active` get a fresh object.
    core.mutate.updateEachEdge(
      (_edgeKey, attrs) => {
        const edgeKind = attrs.type ?? null;
        if (!edgeKind) return attrs;

        const desiredActive = !inactiveLinkKinds.has(edgeKind);
        const currentActive = (attrs.active as boolean | undefined) ?? true;
        if (currentActive === desiredActive) return attrs;

        return { ...attrs, active: desiredActive };
      },
      { attributes: ["active"] }
    );
  };

  return {
    getGraphBBox,
    getNodeLabel,
    getNodeEdges: (nodeIds, direction) => {
      if (nodeIds === null) return new Set<string>();
      return getActiveEdgesForNodes(nodeIds, direction);
    },
    updateNodeAttributes,
    updateEdgeAttributes,
    updateEachNode,
    updateEachEdge,
    applyPerNodeEdgeMasks,
  };
}
