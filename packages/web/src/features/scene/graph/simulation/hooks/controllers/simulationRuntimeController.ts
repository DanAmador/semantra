import type { MutableRefObject } from "react";
import type { Vector3Like } from "three";

import type { SimulationBufferLayout } from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import type {
  RuntimeProjectionFrame,
  SemanticInfluenceSource,
} from "@/features/scene/graph/simulation/buffers/simulationRuntimeBuffers";
import { planeNormalFromQuaternion } from "@/features/scene/graph/simulation/forces/planeConstraintForce";
import type { SimulationForceRefs } from "@/features/scene/graph/simulation/hooks/useSimulationState";
import type { LinkWeights } from "@/features/scene/graph/simulation/lib/linkWeights";
import {
  createSimulationRevisionVector,
  createSimulationUpdateEnvelope,
} from "@/features/scene/graph/simulation/worker/simulationUpdateEnvelope";
import { globalWorkerHandleRef } from "@/features/scene/graph/simulation/worker/workerHandle";
import type { WorkerProjectionFrame } from "@/features/scene/graph/simulation/worker/workerMessages";
import type { ProjectionFrame } from "@/shared/types/simulation";

export const postSimulationRuntime = ({
  layout,
  dimensionality,
  projectionFrame,
  projectionFrameEpoch,
  clusterTargetById,
  semanticSinkIds,
  runtimeSignature,
  edgeActiveStates,
  nodeActiveStates,
  linkWeights,
  nodeScalesRef,
  semanticInfluenceBySink,
  simulationState,
}: {
  layout: SimulationBufferLayout;
  dimensionality: 2 | 3;
  projectionFrame: ProjectionFrame | null;
  projectionFrameEpoch: number;
  clusterTargetById: ReadonlyMap<string, Vector3Like>;
  semanticSinkIds: readonly string[];
  runtimeSignature: string;
  edgeActiveStates?: Uint8Array;
  nodeActiveStates?: Uint8Array;
  /** Per-link strength shares and rest lengths (#116); absent when every link pulls alike. */
  linkWeights?: LinkWeights | null;
  nodeScalesRef: MutableRefObject<Map<string, number>>;
  semanticInfluenceBySink: SemanticInfluenceSource;
  simulationState: SimulationForceRefs;
}) => {
  const runtimeBuffers = simulationState.runtimeBuffersRef.current;
  runtimeBuffers.ensure(layout, semanticSinkIds);

  // Derive the plane normal once here so both the cluster-target projection and
  // the worker post-pass uniform read a ready `{normal, origin}`.
  const runtimeFrame: RuntimeProjectionFrame | null = projectionFrame
    ? {
        normal: planeNormalFromQuaternion(projectionFrame.quaternion),
        origin: projectionFrame.origin,
      }
    : null;

  const baseRuntime = runtimeBuffers.fillRuntime({
    layout,
    dimensionality,
    frame: runtimeFrame,
    nodeScaleById: nodeScalesRef.current,
    clusterTargetById,
    semanticInfluenceBySink,
  });

  const workerFrame: WorkerProjectionFrame | null = runtimeFrame
    ? {
        normal: [runtimeFrame.normal.x, runtimeFrame.normal.y, runtimeFrame.normal.z],
        origin: [runtimeFrame.origin.x, runtimeFrame.origin.y, runtimeFrame.origin.z],
        epoch: projectionFrameEpoch,
      }
    : null;

  let runtime = baseRuntime;
  if (edgeActiveStates || nodeActiveStates || workerFrame || linkWeights) {
    runtime = { ...baseRuntime };
    if (edgeActiveStates) runtime.edgeActiveStates = edgeActiveStates;
    if (nodeActiveStates) runtime.nodeActiveStates = nodeActiveStates;
    runtime.projectionFrame = workerFrame;
    // Built once per layout and rule (useSimulationForceApplication); the post copies them.
    if (linkWeights) {
      runtime.linkStrengths = linkWeights.strengths;
      if (linkWeights.distances) runtime.linkDistances = linkWeights.distances;
    }
  }

  simulationState.runtimeRevisionRef.current += 1;
  globalWorkerHandleRef.current?.post({
    type: "updateRuntimeBuffers",
    envelope: createSimulationUpdateEnvelope({
      channel: "runtime",
      revisions: createSimulationRevisionVector({
        generation: layout.generation,
        topology: layout.generation,
        forcePlan: simulationState.forcePlanRevisionRef.current,
        runtime: simulationState.runtimeRevisionRef.current,
        constraints: simulationState.constraintRevisionRef.current,
      }),
      payload: { runtime, runtimeSignature },
    }),
  });

  return simulationState.runtimeRevisionRef.current;
};
