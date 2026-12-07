import type { Vector3Like } from "three";

import type { SimulationBufferLayout } from "./simulationBuffers";
import { FIXED_FREE_VALUE, NODE_STRIDE } from "./simulationBuffers";

import { projectPointOntoPlane } from "@/features/scene/graph/simulation/forces/planeConstraintForce";
import type { WorkerRuntimeData } from "@/features/scene/graph/simulation/worker/workerMessages";

/** Active plane-projection frame, `{normal, origin}` as the worker post-pass consumes
 *  it; `null` means 3D, so cluster targets keep their world z. */
export interface RuntimeProjectionFrame {
  normal: Vector3Like;
  origin: Vector3Like;
}

export type SemanticInfluenceSource = ReadonlyMap<string, ReadonlyMap<string, number>>;

export class SimulationRuntimeBufferSet {
  private generation = -1;
  private nodeCount = -1;
  private semanticSinkSignature = "";

  public nodeScales = new Float32Array(0);
  public clusterTargets = new Float32Array(0);
  public fixed = new Float32Array(0);
  public semanticInfluences: Record<string, Float32Array> = {};

  public ensure(layout: SimulationBufferLayout, semanticSinkIds: readonly string[]): boolean {
    const sinkSignature = [...semanticSinkIds].sort().join("|");
    const needsResize =
      this.generation !== layout.generation ||
      this.nodeCount !== layout.nodeCount ||
      this.semanticSinkSignature !== sinkSignature;

    if (!needsResize) return false;

    this.generation = layout.generation;
    this.nodeCount = layout.nodeCount;
    this.semanticSinkSignature = sinkSignature;
    this.nodeScales = new Float32Array(layout.nodeCount);
    this.clusterTargets = new Float32Array(layout.nodeCount * NODE_STRIDE);
    this.fixed = new Float32Array(layout.nodeCount * NODE_STRIDE);
    this.semanticInfluences = {};
    semanticSinkIds.forEach((sinkId) => {
      this.semanticInfluences[sinkId] = new Float32Array(layout.nodeCount);
    });
    this.clearFixed();
    return true;
  }

  public fillRuntime({
    layout,
    dimensionality,
    frame,
    nodeScaleById,
    clusterTargetById,
    semanticInfluenceBySink,
  }: {
    layout: SimulationBufferLayout;
    dimensionality: 2 | 3;
    /** When present, cluster targets are projected onto the frame plane so cluster/axis
     *  forces pull on-plane instead of fighting the constraint each tick; absent means 3D. */
    frame?: RuntimeProjectionFrame | null;
    nodeScaleById: ReadonlyMap<string, number>;
    clusterTargetById: ReadonlyMap<string, Vector3Like>;
    semanticInfluenceBySink: SemanticInfluenceSource;
  }): WorkerRuntimeData {
    this.nodeScales.fill(1);
    this.clusterTargets.fill(0);
    layout.nodeIds.forEach((nodeId, index) => {
      this.nodeScales[index] = nodeScaleById.get(nodeId) ?? 1;
      const cluster = clusterTargetById.get(nodeId);
      if (!cluster) return;
      const offset = index * NODE_STRIDE;
      const point = {
        x: Number(cluster.x ?? 0),
        y: Number(cluster.y ?? 0),
        z: Number(cluster.z ?? 0),
      };
      // Hard projection (decay = 1): the target must land exactly on the plane.
      const target = frame
        ? projectPointOntoPlane(point, frame.normal, frame.origin)
        : point;
      this.clusterTargets[offset] = target.x;
      this.clusterTargets[offset + 1] = target.y;
      this.clusterTargets[offset + 2] = target.z;
    });

    Object.entries(this.semanticInfluences).forEach(([sinkId, values]) => {
      values.fill(0);
      const nodeMap = semanticInfluenceBySink.get(sinkId);
      if (!nodeMap) return;
      layout.nodeIds.forEach((nodeId, index) => {
        values[index] = nodeMap.get(nodeId) ?? 0;
      });
    });

    return {
      dimensionality,
      nodeScales: this.nodeScales,
      clusterTargets: this.clusterTargets,
      semanticInfluences: this.semanticInfluences,
    };
  }

  public clearFixed(): Float32Array {
    this.fixed.fill(FIXED_FREE_VALUE);
    for (let i = 0; i < this.nodeCount; i += 1) {
      this.fixed[i * NODE_STRIDE + 3] = 0;
    }
    return this.fixed;
  }
}
