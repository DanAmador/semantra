import type { MutableRefObject } from "react";
import type { Vector3Like } from "three";

import { resolveEndpointId } from "@/entities/brain/lib/forceGraph";
import type { ForcePipelineContribution } from "@/features/scene/graph/simulation/domain/forceEngine/contributions";
import { FORCE_TYPES } from "@/features/scene/graph/simulation/domain/forceEngine/forceTypes";
import { mergeForceSpecs } from "@/features/scene/graph/simulation/domain/forceEngine/mergeForceSpecs";
import type {
  ForceRuntimeContext,
  ForceSpec,
} from "@/features/scene/graph/simulation/domain/forceEngine/types";
import {
  planeNormalFromQuaternion,
  type PlaneConstraintForceSpecParams,
} from "@/features/scene/graph/simulation/forces/planeConstraintForce";
import type { SimulationNode } from "@/features/scene/graph/simulation/state";
import type { LinkObject, NodeObject } from "@/shared/types/graphData";
import type { ProjectionFrame } from "@/shared/types/simulation";

/** Stable id for the always-last plane-projection constraint layer. */
const PLANE_CONSTRAINT_FORCE_ID = "planeConstraint";

/** Build the always-last plane-constraint spec for a given frame; `null` frame (3D) means no layer. */
const buildPlaneConstraintSpec = (
  frame: ProjectionFrame | null,
  epoch: number,
): ForceSpec | null => {
  if (!frame) return null;
  const params: PlaneConstraintForceSpecParams = {
    quaternion: frame.quaternion,
    origin: frame.origin,
    epoch,
  };
  return {
    id: PLANE_CONSTRAINT_FORCE_ID,
    type: FORCE_TYPES.PLANE_CONSTRAINT,
    enabled: true,
    params: params as unknown as ForceSpec["params"],
  };
};

export type ForceNode = SimulationNode & {
  scale?: number;
  kind?: string | null;
  type?: string | null;
};

export interface ForceLink extends LinkObject {
  active?: boolean;
}

export interface ForceRuntimeLink extends ForceLink {
  source: SimulationNode;
  target: SimulationNode;
}

export interface PipelineDiff {
  pipelineEpoch: number;
  pipelineChanged: boolean;
  pipelineShapeUnchanged: boolean;
  nextPipelineSignature: string;
  structureChanged: boolean;
}

export interface ForceFramePlan {
  mergedSpecs: ForceSpec[];
  nextForceIds: Set<string>;
  ctx: ForceRuntimeContext;
  currentMode: string;
  interactionActive: boolean;
  simulationWarmRequestCount: number;
  pipelineDiff: PipelineDiff;
}

export const getNodeId = (node: NodeObject): string => String(node.id ?? "");

const computePipelineDiff = ({
  forceSpecsEpoch,
  forceOverlaysEpoch,
  constraintsEpoch,
  mergedSpecs,
  previousEpoch,
  previousSignature,
  structureChanged,
}: {
  forceSpecsEpoch: number;
  forceOverlaysEpoch: number;
  constraintsEpoch: number;
  mergedSpecs: readonly {
    id: string;
    type: string;
    enabled: boolean;
    priority?: number;
  }[];
  previousEpoch: number;
  previousSignature: string;
  structureChanged: boolean;
}): PipelineDiff => {
  const nextPipelineSignature = mergedSpecs
    .map(
      (spec) =>
        `${spec.id}:${spec.type}:${spec.enabled ? 1 : 0}:${spec.priority ?? 0}`,
    )
    .sort()
    .join("|");
  const pipelineEpoch = forceSpecsEpoch + forceOverlaysEpoch + constraintsEpoch;

  return {
    pipelineEpoch,
    pipelineChanged: previousEpoch !== pipelineEpoch,
    pipelineShapeUnchanged: previousSignature === nextPipelineSignature,
    nextPipelineSignature,
    structureChanged,
  };
};

export const buildForceFramePlan = ({
  forceSpecsEpoch,
  forceOverlaysEpoch,
  constraintsEpoch,
  previousPipelineEpoch,
  previousPipelineSignature,
  structureChanged,
  baseSpecsFromStore,
  overlayContributions,
  suppressDefaultPipeline,
  currentMode,
  currentDragActive,
  currentSinkDragActive,
  simulationWarmRequestCount,
  resolvedLinks,
  clusterNodePositions,
  semanticEnabled,
  semanticInfluenceBySink,
  nodeScalesRef,
  dimensionality,
  projectionFrame,
  projectionFrameEpoch,
}: {
  forceSpecsEpoch: number;
  forceOverlaysEpoch: number;
  constraintsEpoch: number;
  previousPipelineEpoch: number;
  previousPipelineSignature: string;
  structureChanged: boolean;
  baseSpecsFromStore: ForceSpec[];
  overlayContributions: readonly ForcePipelineContribution[];
  suppressDefaultPipeline: boolean;
  currentMode: string;
  currentDragActive: boolean;
  currentSinkDragActive: boolean;
  simulationWarmRequestCount: number;
  resolvedLinks: ForceRuntimeLink[];
  clusterNodePositions: Map<string, Vector3Like>;
  semanticEnabled: boolean;
  semanticInfluenceBySink: Map<string, Map<string, number>>;
  nodeScalesRef: MutableRefObject<Map<string, number>>;
  dimensionality: 2 | 3;
  /** Projection frame; `null` means 3D, no plane-constraint layer. */
  projectionFrame: ProjectionFrame | null;
  /** Frame epoch, bumps on every frame change (resets the soft-glide timer). */
  projectionFrameEpoch: number;
}): ForceFramePlan => {
  const effectiveBaseSpecs = suppressDefaultPipeline ? [] : baseSpecsFromStore;
  const baseMergedSpecs = mergeForceSpecs(effectiveBaseSpecs, overlayContributions);

  // Plane-projection constraint is appended always last so it flattens after
  // every other force has contributed. Absent in 3D (frame === null).
  const planeSpec = buildPlaneConstraintSpec(projectionFrame, projectionFrameEpoch);
  const mergedSpecs = planeSpec ? [...baseMergedSpecs, planeSpec] : baseMergedSpecs;

  const pipelineDiff = computePipelineDiff({
    forceSpecsEpoch,
    forceOverlaysEpoch,
    constraintsEpoch,
    mergedSpecs,
    previousEpoch: previousPipelineEpoch,
    previousSignature: previousPipelineSignature,
    structureChanged,
  });

  // Derive the plane frame (unit normal + origin) once per plan build for
  // frame-aware forces; `null` in 3D.
  const frame = projectionFrame
    ? {
        normal: planeNormalFromQuaternion(projectionFrame.quaternion),
        origin: projectionFrame.origin,
      }
    : null;

  const ctx: ForceRuntimeContext = {
    dimensionality,
    frame,
    links: resolvedLinks,
    getNodeId,
    getNodeScale: (node: NodeObject) => {
      const nodeId = getNodeId(node);
      const typedNode = node as ForceNode;
      return nodeScalesRef.current.get(nodeId) ?? typedNode.scale ?? 1;
    },
    getClusterTarget: (axis: "x" | "y" | "z", node: NodeObject) => {
      const nodeId = getNodeId(node);
      const pos = clusterNodePositions.get(nodeId);
      return pos?.[axis] ?? 0;
    },
    gravity: {
      getNodeInfluence01: () => 1,
    },
    semantic: {
      // Signed influence: value carries the sign (+ captured, − rejected).
      getNodeInfluenceSigned: (nodeId: string, sinkId: string) => {
        if (!semanticEnabled) return 0;
        return semanticInfluenceBySink.get(String(sinkId))?.get(nodeId) ?? 0;
      },
      getNodesInfluencedBySink: (sinkId: string) => {
        if (!semanticEnabled) return undefined;
        const map = semanticInfluenceBySink.get(String(sinkId));
        if (!map) return undefined;
        // Captured list is positive-only: without this filter, scored-rejected
        // (negative) nodes would count as "influenced" and wrongly trip the
        // has-members async gate for a rejection-only sink.
        const members: string[] = [];
        for (const [nodeId, value] of map) {
          if (value > 0) members.push(nodeId);
        }
        return members;
      },
    },
  };

  return {
    mergedSpecs,
    nextForceIds: new Set(mergedSpecs.map((spec) => spec.id)),
    ctx,
    currentMode,
    interactionActive: currentDragActive || currentSinkDragActive,
    simulationWarmRequestCount,
    pipelineDiff,
  };
};

export const resolveAndFilterLinks = ({
  links,
  nodeLookup,
  collapsedNodes,
  validNodeIds,
  simulationNodeIds,
}: {
  links: readonly ForceLink[];
  nodeLookup: ReadonlyMap<string, SimulationNode>;
  collapsedNodes: ReadonlySet<string>;
  validNodeIds: ReadonlySet<string>;
  simulationNodeIds: ReadonlySet<string>;
}): ForceRuntimeLink[] => {
  const resolved: ForceRuntimeLink[] = [];

  links.forEach((link) => {
    if (link.active === false) return;

    const sourceId = resolveEndpointId(link.source);
    const targetId = resolveEndpointId(link.target);
    if (!sourceId || !targetId) return;
    if (!validNodeIds.has(sourceId) || !validNodeIds.has(targetId)) return;
    if (!simulationNodeIds.has(sourceId) || !simulationNodeIds.has(targetId))
      return;
    if (collapsedNodes.has(sourceId) || collapsedNodes.has(targetId)) return;

    const sourceNode = nodeLookup.get(sourceId);
    const targetNode = nodeLookup.get(targetId);
    if (!sourceNode || !targetNode) return;

    resolved.push({
      ...link,
      source: sourceNode,
      target: targetNode,
    });
  });

  return resolved;
};
