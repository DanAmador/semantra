import type { SimulationUpdateEnvelope } from "./simulationUpdateEnvelope";

import type { TransferableSimulationLayout } from "@/features/scene/graph/simulation/buffers/simulationBuffers";

export interface WorkerForceSpec {
  id: string;
  type: string;
  enabled: boolean;
  priority?: number;
  params: Record<string, unknown>;
}

/** Projection-frame uniform shipped to the worker; normal is derived on the main
 *  thread so the worker needs no three import. `epoch` bumps on frame change so the
 *  worker can reset its soft-glide timer. */
export interface WorkerProjectionFrame {
  normal: [number, number, number];
  origin: [number, number, number];
  epoch: number;
}

export interface WorkerRuntimeData {
  dimensionality: 2 | 3;
  nodeScales: Float32Array;
  clusterTargets: Float32Array;
  semanticInfluences: Record<string, Float32Array>;
  /** Plane-projection frame uniform. Absent/null means 3D, no projection. */
  projectionFrame?: WorkerProjectionFrame | null;
  /** Per-edge active mask, parallel to layout.links. 1 = active, 0 = inactive. Absent means all active. */
  edgeActiveStates?: Uint8Array;
  /** Per-node active mask, parallel to layout.nodes. 1 = active, 0 = inactive. Absent means all active. */
  nodeActiveStates?: Uint8Array;
  /**
   * Per-link share of the link force's strength, parallel to layout.links (#116): 1 for a link
   * that holds the layout, a small share for a cross-link. Absent means every link pulls alike.
   */
  linkStrengths?: Float32Array;
  /** Per-link rest length, parallel to layout.links; 0 keeps the link force's own distance. Absent means all do. */
  linkDistances?: Float32Array;
}

export interface WorkerReheat {
  currentMode: string;
  pipelineChanged: boolean;
  pipelineShapeUnchanged: boolean;
  structureChanged: boolean;
  interactionActive: boolean;
  simulationWarmRequestCount: number;
  /** How much of the topology changed at the last rebuild. Absent means full heat. */
  structureDelta?: { added: number; removed: number; total: number };
}

export interface WorkerForceLayerSpec extends WorkerForceSpec {
  executionTarget: "workerD3Adapter" | "workerBufferKernel";
}

export interface WorkerForcePlanPayload {
  layers: WorkerForceLayerSpec[];
  reheat: WorkerReheat;
  runtimeSignature: string;
  topologyGeneration: number;
}

export interface WorkerRuntimePayload {
  runtime: WorkerRuntimeData;
  runtimeSignature: string;
}

export interface WorkerConstraintsPayload {
  fixed: Float32Array;
}

export interface WorkerInstrumentationCounters {
  physicsSteps: number;
  publishes: number;
  forcePlanUpdates: number;
  runtimeBufferUpdates: number;
  constraintUpdates: number;
}

export type WorkerInbound =
  | {
      type: "initTopology";
      generation: number;
      layout: TransferableSimulationLayout;
      dimensionality: 2 | 3;
      initialAlpha: number;
      initialAlphaTarget: number;
    }
  | {
      type: "updateForcePlan";
      envelope: SimulationUpdateEnvelope<"forcePlan", WorkerForcePlanPayload>;
    }
  | {
      type: "updateRuntimeBuffers";
      envelope: SimulationUpdateEnvelope<"runtime", WorkerRuntimePayload>;
    }
  | {
      type: "updateConstraints";
      envelope: SimulationUpdateEnvelope<"constraints", WorkerConstraintsPayload>;
    }
  | {
      type: "updatePositions";
      generation: number;
      positions: Float32Array;
      velocities: Float32Array;
    }
  | { type: "releasePositions"; generation: number; positions: Float32Array }
  | { type: "stop"; generation: number }
  | { type: "pulse"; generation: number; alpha: number; alphaTarget: number }
  | { type: "setAlphaTarget"; generation: number; value: number }
  /** How many warm requests the main thread holds (keep-alives too), sent on every change: the
   *  worker keeps ticking while one is open, so a cooled one must reach it or it never idles. */
  | { type: "warmRequests"; generation: number; count: number }
  /** Heat the neighbourhood of these dragged node indices (#67); an empty
   *  list releases the heat so it cools off. */
  | { type: "localHeat"; generation: number; sourceIndices: number[] }
  /** Set these nodes' velocities (flat xyz triples, world units per tick):
   *  the inertia of a released drag. */
  | { type: "impulse"; generation: number; indices: number[]; velocities: number[] }
  | { type: "pause"; generation: number }
  | { type: "resume"; generation: number };

export type WorkerOutbound =
  | {
      type: "positions";
      generation: number;
      sequence: number;
      positions: Float32Array;
      velocities: Float32Array;
      alpha: number;
      nodeCount: number;
    }
  | { type: "settled"; generation: number }
  | {
      type: "instrumentation";
      generation: number;
      counters: WorkerInstrumentationCounters;
    };
