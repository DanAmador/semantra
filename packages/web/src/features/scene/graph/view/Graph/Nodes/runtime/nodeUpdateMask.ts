import type { NodeUpdateBatch } from "../../Coordinator/types";

export interface NodeUpdateMask {
  needsAnyUpdate: boolean;
  needsMatrixUpdate: boolean;
  needsColorUpdate: boolean;
  needsPositionTextureUpdate: boolean;
  needsEmissiveTextureUpdate: boolean;
}

export interface ComputeMaskParams {
  batch: NodeUpdateBatch;
  positionsChanged: boolean;
  visualStyleDirty: boolean;
  /** Only the node colours changed (a Group's colours): rewrites colour, not matrix or emissive. */
  nodeColorsDirty?: boolean;
  projectionOpacityDirty: boolean;
  poolChanged: boolean;
  meshReplaced: boolean;
  activeNodeCountChanged: boolean;
}

export function computeNodeUpdateMask({
  batch,
  positionsChanged,
  visualStyleDirty,
  nodeColorsDirty = false,
  projectionOpacityDirty,
  poolChanged,
  meshReplaced,
  activeNodeCountChanged,
}: ComputeMaskParams): NodeUpdateMask {
  const hasBatchUpdates =
    batch.colors.size > 0 ||
    batch.scales.size > 0 ||
    batch.opacities.size > 0 ||
    batch.emissives.size > 0 ||
    batch.needsColorUpdate ||
    batch.needsMatrixUpdate ||
    batch.needsTextureUpdate;

  const needsAnyUpdate =
    positionsChanged ||
    visualStyleDirty ||
    nodeColorsDirty ||
    projectionOpacityDirty ||
    hasBatchUpdates ||
    poolChanged ||
    meshReplaced ||
    activeNodeCountChanged;

  const needsMatrixUpdate =
    positionsChanged ||
    visualStyleDirty ||
    batch.scales.size > 0 ||
    batch.needsMatrixUpdate ||
    poolChanged ||
    meshReplaced ||
    activeNodeCountChanged;

  const needsColorUpdate =
    visualStyleDirty ||
    nodeColorsDirty ||
    batch.colors.size > 0 ||
    batch.needsColorUpdate ||
    poolChanged ||
    meshReplaced ||
    activeNodeCountChanged;

  const needsPositionTextureUpdate =
    positionsChanged ||
    visualStyleDirty ||
    projectionOpacityDirty ||
    batch.opacities.size > 0 ||
    batch.needsTextureUpdate ||
    poolChanged ||
    meshReplaced ||
    activeNodeCountChanged;

  const needsEmissiveTextureUpdate =
    visualStyleDirty ||
    batch.emissives.size > 0 ||
    batch.needsTextureUpdate ||
    poolChanged ||
    meshReplaced ||
    activeNodeCountChanged;

  return {
    needsAnyUpdate,
    needsMatrixUpdate,
    needsColorUpdate,
    needsPositionTextureUpdate,
    needsEmissiveTextureUpdate,
  };
}
