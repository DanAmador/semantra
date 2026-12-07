import type { Clock } from "three";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain";
import type { NodeObject } from "@/shared/types/graphData";
import type { NodeStyle } from "@/shared/types/visualState";

// Batch of updates to apply to node geometry. Positions are NOT included; they're updated per-frame from simulation data.
export interface NodeUpdateBatch {
  colors: Map<string, string>;
  /** opacity 0-1 */
  opacities: Map<string, number>;
  emissives: Map<string, number>;
  scales: Map<string, number>;
  labelScales: Map<string, number>;
  needsTextureUpdate: boolean;
  needsMatrixUpdate: boolean;
  needsColorUpdate: boolean;
  needsLabelUpdate: boolean;
}

export interface EdgeUpdateBatch {
  // state/prevState are shader state indices; transitionStart is the clock (seconds) at the state change, and the shader cross-fades between them.
  styles: Map<
    string,
    {
      state: number;
      prevState: number;
      transitionStart: number;
      curvature: number;
    }
  >;
  nodeIndices: Map<string, { source: number; target: number }>;
  needsStyleUpdate: boolean;
  needsNodeIndexUpdate: boolean;
}

// API for the coordinator to write updates to node geometry; the geometry itself is a passive render target with no knowledge of events or stores.
export interface NodeGeometryApi {
  nodeAdded(nodeId: string): void;

  nodeRemoved(nodeId: string): void;

  clearNodes(): void;

  /** Forces a full node style/material rewrite on the next frame. */
  markVisualStyleDirty(): void;

  /** Forces only the node colours to be rewritten on the next frame (not matrices or emissive). */
  markNodeColorsDirty(): void;

  /** Marks only projection opacity dirty, triggering a position texture update (dimming). */
  markProjectionOpacityDirty(): void;

  applyUpdates(
    batch: NodeUpdateBatch,
    clock: Clock,
    getNodeStyle: (node: NodeObject<BrainNodeAttributes>) => NodeStyle,
  ): void;

  setColor(nodeId: string, color: string): void;

  setOpacity(nodeId: string, opacity: number): void;

  setEmissive(nodeId: string, emissive: number): void;

  setScale(nodeId: string, scale: number): void;

  markMatrixDirty(): void;

  markColorDirty(): void;
}

// API for the coordinator to write updates to edge geometry; the geometry itself is a passive render target with no knowledge of events or stores.
export interface EdgeGeometryApi {
  applyUpdates(batch: EdgeUpdateBatch, clock: Clock): void;

  setStyle(edgeKey: string, state: number, curvature: number): void;

  setNodeIndices(edgeKey: string, source: number, target: number): void;

  markStyleDirty(): void;

  markNodeIndexDirty(): void;

  rebuildEdges(): void;

  /** Lets go of the removal ghost links whose time is up (#75), leaving every other link as it is. */
  releaseFadedLinks(): void;
}
