// Factory and reset helpers for the per-frame node/edge update batches; keeps batch shape in one place, out of AttributeAccumulator.
import type { NodeUpdateBatch, EdgeUpdateBatch } from "./types";

export const createNodeBatch = (): NodeUpdateBatch => ({
  colors: new Map(),
  opacities: new Map(),
  emissives: new Map(),
  scales: new Map(),
  labelScales: new Map(),
  needsTextureUpdate: false,
  needsMatrixUpdate: false,
  needsColorUpdate: false,
  needsLabelUpdate: false,
});

export const resetNodeBatch = (batch: NodeUpdateBatch): void => {
  batch.colors.clear();
  batch.opacities.clear();
  batch.emissives.clear();
  batch.scales.clear();
  batch.labelScales.clear();
  batch.needsTextureUpdate = false;
  batch.needsMatrixUpdate = false;
  batch.needsColorUpdate = false;
  batch.needsLabelUpdate = false;
};

export const createEdgeBatch = (): EdgeUpdateBatch => ({
  styles: new Map(),
  nodeIndices: new Map(),
  needsStyleUpdate: false,
  needsNodeIndexUpdate: false,
});

export const resetEdgeBatch = (batch: EdgeUpdateBatch): void => {
  batch.styles.clear();
  batch.nodeIndices.clear();
  batch.needsStyleUpdate = false;
  batch.needsNodeIndexUpdate = false;
};
