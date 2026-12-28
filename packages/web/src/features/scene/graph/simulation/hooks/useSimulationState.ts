import { useMemo, useRef, type MutableRefObject } from "react";

import { SimulationRuntimeBufferSet } from "@/features/scene/graph/simulation/buffers/simulationRuntimeBuffers";
import type { SimulationStoreState } from "@/features/scene/graph/simulation/state";

type SimulationRuntimeState = SimulationStoreState;

export interface SimulationForceRefs {
  structureChangedRef: MutableRefObject<boolean>;
  prevSimulationRef: MutableRefObject<SimulationRuntimeState["simulationLayout"]>;
  latestApplyForcesRef: MutableRefObject<() => void>;
  lastHandledTopologyVersionRef: MutableRefObject<number>;
  pipelineEpochRef: MutableRefObject<number>;
  pipelineSignatureRef: MutableRefObject<string>;
  clusterKickTimeoutIdRef: MutableRefObject<number | null>;
  forcePlanRevisionRef: MutableRefObject<number>;
  runtimeRevisionRef: MutableRefObject<number>;
  constraintRevisionRef: MutableRefObject<number>;
  lastNodeActiveSigRef: MutableRefObject<string>;
  runtimeBuffersRef: MutableRefObject<SimulationRuntimeBufferSet>;
}

export const useSimulationState = ({
  simulationLayout,
  simulationTopologyVersion,
}: {
  simulationLayout: SimulationRuntimeState["simulationLayout"];
  simulationTopologyVersion: number;
}): SimulationForceRefs => {
  const structureChangedRef = useRef(false);
  const prevSimulationRef = useRef(simulationLayout);
  const latestApplyForcesRef = useRef<() => void>(() => {});
  const lastHandledTopologyVersionRef = useRef(simulationTopologyVersion);
  const pipelineEpochRef = useRef<number>(-1);
  const pipelineSignatureRef = useRef<string>("");
  const clusterKickTimeoutIdRef = useRef<number | null>(null);

  const forcePlanRevisionRef = useRef(0);
  const runtimeRevisionRef = useRef(0);
  const constraintRevisionRef = useRef(0);
  const lastNodeActiveSigRef = useRef("all");
  const runtimeBuffersRef = useRef(new SimulationRuntimeBufferSet());

  return useMemo(
    () => ({
      structureChangedRef,
      prevSimulationRef,
      latestApplyForcesRef,
      lastHandledTopologyVersionRef,
      pipelineEpochRef,
      pipelineSignatureRef,
      clusterKickTimeoutIdRef,
      forcePlanRevisionRef,
      runtimeRevisionRef,
      constraintRevisionRef,
      lastNodeActiveSigRef,
      runtimeBuffersRef,
    }),
    [
      clusterKickTimeoutIdRef,
      lastHandledTopologyVersionRef,
      latestApplyForcesRef,
      pipelineEpochRef,
      pipelineSignatureRef,
      prevSimulationRef,
      structureChangedRef,
      forcePlanRevisionRef,
      runtimeRevisionRef,
      constraintRevisionRef,
      lastNodeActiveSigRef,
      runtimeBuffersRef,
    ],
  );
};
