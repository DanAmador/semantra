import type { Object3D, Color, InstancedMesh } from "three";

import type { NodeUpdateBatch } from "../../Coordinator/types";
import type { NodeGpuPool } from "../NodeGpuPool";

import { collectProjectionNodeIds } from "./nodeIdProjection";
import { syncInstancedNodeMaterialUniforms } from "./nodeMaterialSync";
import { resolveNodePositionReader } from "./nodePositionReader";
import { reconcileNodeSlots } from "./nodeSlotReconciliation";
import { computeNodeUpdateMask } from "./nodeUpdateMask";
import { writeRemovalFadeOpacities } from "./removalFadeSlots";
import { resizeInstancedMesh } from "./resizeInstancedMesh";
import { writeNodeInstance } from "./writeNodeInstance";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain";
import { renderQueue } from "@/features/scene/canvas/render/renderQueue";
import type { ArrivalSprings } from "@/features/scene/graph/view/Graph/projection/arrivalSprings";
import type { RemovalFades } from "@/features/scene/graph/view/Graph/projection/removalFades";
import type { NodeObject } from "@/shared/types/graphData";
import type { NodeStyle } from "@/shared/types/visualState";

/** Per-frame mutable state carried across calls; the hook owns these as refs, this object
 * is a thin view the runtime reads/writes in place outside the React render cycle. */
export interface NodeGeometryFrameState {
  lastActiveNodeCount: number;
  lastAppliedPositionSequence: number;
  lastMappedSimulationGeneration: number | null;
  lastMesh: InstancedMesh | null;
  /** The pool's `generation` the mesh was last sized for; the pool grows when its slots run out. */
  lastPoolGeneration: number;
  visualStyleDirty: boolean;
  /** Only the node colours are stale (`markNodeColorsDirty`). */
  nodeColorsDirty: boolean;
  projectionOpacityDirty: boolean;
  /** Incremented whenever the position texture layout changes. */
  nodePositionVersion: number;
  /** Something was arriving last frame: one more full redraw lands the last of it at its own size. */
  arrivalsDrawn?: boolean;
}

export interface SimulationLayoutSnapshot {
  generation: number;
  nodeIds: string[];
  nodeIndexById: Map<string, number>;
  positions: Float32Array | null;
}

export interface ApplyNodeGeometryUpdatesParams {
  mesh: InstancedMesh;
  pool: NodeGpuPool;
  nodes: NodeObject<BrainNodeAttributes>[];
  batch: NodeUpdateBatch;
  getNodeStyle: (node: NodeObject<BrainNodeAttributes>) => NodeStyle;
  getNodeTypeColor: (type: string | null) => string;
  /** The Outline Grouping's node colours, when it colours nodes (`writeNodeInstance`). */
  groupNodeColors?: ReadonlyMap<string, string>;
  simulationLayout: SimulationLayoutSnapshot | null;
  latestRenderPositions: Float32Array | null;
  latestRenderSequence: number;
  nodeStride: number;
  /** Mutable per-frame state (read + written in place). */
  state: NodeGeometryFrameState;
  /** Scratch Object3D reused every node; never allocated here. */
  tempObject: Object3D;
  /** Scratch Color reused every node; never allocated here. */
  tempColor: Color;
  /** Removal fades (#75): nodes that left keep their slots as fading ghosts until these let go. */
  removalFades?: RemovalFades;
  /** Nodes still arriving: drawn easing in, and every frame redrawn while any is. */
  arrivals?: ArrivalSprings;
}

/** Applies one frame of node geometry updates; the perf-critical `applyUpdates` body,
 * free of React coupling and no per-node allocations (scratch objects are caller-supplied). */
export function applyNodeGeometryUpdates({
  mesh,
  pool,
  nodes,
  batch,
  getNodeStyle,
  getNodeTypeColor,
  groupNodeColors,
  simulationLayout,
  latestRenderPositions,
  latestRenderSequence,
  nodeStride,
  state,
  tempObject,
  tempColor,
  removalFades,
  arrivals,
}: ApplyNodeGeometryUpdatesParams): void {
  const nodeIds = collectProjectionNodeIds(nodes);
  const fading = removalFades?.hasFades() === true || pool.getGhostCount() > 0;

  if (nodeIds.length === 0 && !fading) {
    if (pool.getActiveNodeCount() > 0) {
      pool.clear();
      mesh.count = 0;
      state.lastActiveNodeCount = 0;
      state.lastMappedSimulationGeneration = null;
      state.nodePositionVersion += 1;
    }
    return;
  }

  const reconciliation = reconcileNodeSlots(
    pool,
    nodeIds,
    simulationLayout,
    state.lastMappedSimulationGeneration,
    removalFades?.isFadingNode
  );
  const poolChanged = reconciliation.poolChanged;
  // Ghosts fade every frame of their window, whether or not anything else moved.
  if (removalFades) writeRemovalFadeOpacities(pool, removalFades);
  state.lastMappedSimulationGeneration = reconciliation.nextGeneration;

  // The pool grew since the mesh was sized (more nodes than slots; the reconcile above is what
  // grows it): make room for every slot and write every node again, as for a replaced mesh. Per
  // frame this is one number compared.
  const poolGrew = state.lastPoolGeneration !== pool.generation;
  if (poolGrew) {
    resizeInstancedMesh(mesh, pool.capacity);
    state.lastPoolGeneration = pool.generation;
    // Whatever sized itself from the pool earlier in this frame (the territories) saw the old size:
    // one more frame lets it correct, under the demand loop too.
    renderQueue.requestFrame("node-pool-grown");
  }
  const meshReplaced = state.lastMesh !== mesh || poolGrew;
  state.lastMesh = mesh;

  const currentPositionSequence = latestRenderSequence;
  // An arrival moves what is drawn every frame, as a layout step does, and the frame after the last
  // one ends draws it at its own size, opacity and spot.
  const arriving = arrivals?.hasArrivals() === true;
  const arrivalFrame = arriving || state.arrivalsDrawn === true;
  state.arrivalsDrawn = arriving;
  const positionsChanged =
    currentPositionSequence !== state.lastAppliedPositionSequence || arrivalFrame;
  const visualStyleDirty = state.visualStyleDirty;
  const nodeColorsDirty = state.nodeColorsDirty;
  const projectionOpacityDirty = state.projectionOpacityDirty;
  const activeNodeCountChanged =
    state.lastActiveNodeCount !== pool.getActiveNodeCount();
  const highWaterMark = pool.getHighWaterMark();

  const mask = computeNodeUpdateMask({
    batch,
    positionsChanged,
    visualStyleDirty,
    nodeColorsDirty,
    projectionOpacityDirty,
    poolChanged,
    meshReplaced,
    activeNodeCountChanged,
  });

  mesh.count = highWaterMark;
  if (!mask.needsAnyUpdate) {
    return;
  }

  const positionReader = resolveNodePositionReader(
    latestRenderPositions,
    simulationLayout?.positions ?? null,
    nodeStride
  );

  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (node.id == null) continue;
    const nodeId = String(node.id);
    const gpuSlot = pool.getSlot(nodeId);
    if (gpuSlot === undefined) continue;

    writeNodeInstance({
      node,
      nodeId,
      gpuSlot,
      pool,
      mesh,
      batch,
      style: getNodeStyle(node),
      positionReader,
      needsMatrixUpdate: mask.needsMatrixUpdate,
      needsColorUpdate: mask.needsColorUpdate,
      getNodeTypeColor,
      groupNodeColors,
      tempObject,
      tempColor,
      arrivals,
    });
  }

  state.lastActiveNodeCount = pool.getActiveNodeCount();
  state.lastAppliedPositionSequence = currentPositionSequence;
  state.visualStyleDirty = false;
  state.nodeColorsDirty = false;
  state.projectionOpacityDirty = false;

  if (mask.needsPositionTextureUpdate) {
    pool.positionTexture.needsUpdate = true;
  }
  if (mask.needsEmissiveTextureUpdate) {
    pool.emissiveTexture.needsUpdate = true;
  }
  if (poolChanged || activeNodeCountChanged) {
    state.nodePositionVersion += 1;
  }

  syncInstancedNodeMaterialUniforms(mesh.material as never, pool);

  if (mask.needsMatrixUpdate) {
    mesh.instanceMatrix.needsUpdate = true;
  }
  if (mesh.instanceColor && mask.needsColorUpdate) {
    mesh.instanceColor.needsUpdate = true;
  }
}
