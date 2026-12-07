import { useCallback, useEffect } from "react";
import { useShallow } from "zustand/react/shallow";

import { useGraphStore } from "@/entities/brain/store";
import { useGraphProjectionRuntime } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { useGraphVisualRuntime } from "@/features/scene/graph/runtime/GraphVisualRuntime";
import {
  buildEdgeActiveStates,
  buildNodeActiveStates,
  computeActiveStateSignature,
} from "@/features/scene/graph/simulation/domain/buildActiveStateBuffers";
import {
  buildProjectionFrameSignature,
  buildRuntimeSignature,
} from "@/features/scene/graph/simulation/domain/buildRuntimeSignature";
import { buildWorkerReheat } from "@/features/scene/graph/simulation/domain/buildWorkerReheat";
import {
  buildForceFramePlan,
  type ForceLink,
} from "@/features/scene/graph/simulation/domain/pipelineUtils";
import { collectForceFrameInputs } from "@/features/scene/graph/simulation/hooks/collectForceFrameInputs";
import { useSimulationControllers } from "@/features/scene/graph/simulation/hooks/useSimulationControllers";
import type { SimulationForceRefs } from "@/features/scene/graph/simulation/hooks/useSimulationState";
import { createLinkWeightsCache } from "@/features/scene/graph/simulation/lib/linkWeights";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { globalWorkerHandleRef } from "@/features/scene/graph/simulation/worker/workerHandle";
import { useSimulationConfigStore } from "@/shared/store";
import { useProjectionFocusStore } from "@/shared/store/projectionFocusStore";

const buildSemanticInfluenceSignature = (
  influenceBySink: ReadonlyMap<string, ReadonlyMap<string, number>>,
) =>
  Array.from(influenceBySink.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([sinkId, nodeMap]) => {
      const nodeSig = Array.from(nodeMap.entries())
        // Hash all signed values: a member flipping to rejection, or a rejection's
        // depth shifting, must change the signature so a threshold drag re-posts.
        .filter(([, value]) => value !== 0)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([nodeId, value]) => `${nodeId}=${value.toFixed(4)}`)
        .join(",");
      return `${sinkId}[${nodeSig}]`;
    })
    .join("|");

/** Per-link strength shares (#116), rebuilt only when the layout or the link rule changes. */
const linkWeightsCache = createLinkWeightsCache();

/** Collects state, builds force plans, warm-starts layouts, and posts instructions
 *  to the physics worker. */
export const useSimulationForceApplication = ({
  simulationState,
}: {
  simulationState: SimulationForceRefs;
}) => {
  const { nodeScalesRef } = useGraphVisualRuntime();
  const { projectionRef } = useGraphProjectionRuntime();
  const { brain } = useGraphStore(
    useShallow((state) => ({
      brain: state.brain,
    })),
  );
  const { simulation } = useSimulationStore(
    useShallow((state) => ({
      simulation: state.simulation,
    })),
  );

  const {
    semanticEnabled,
    semanticInfluenceBySink,
    postConstraints,
    postRuntime,
    buildPlan,
    postForcePlan,
  } = useSimulationControllers(simulationState);

  const applyForces = useCallback(() => {
    const sim = simulation;
    if (!sim) return;

    const collected = collectForceFrameInputs({
      sim,
      projectionRef,
      brain,
      runtime: useSimulationStore.getState(),
      config: useSimulationConfigStore.getState(),
    });
    if (!collected) return;

    const {
      currentEnabled,
      currentMode,
      currentDragActive,
      currentSinkDragActive,
      simulationWarmRequestCount,
      baseSpecsFromStore,
      overlayContributions,
      suppressDefaultPipeline,
      resolvedLinks,
      clusterNodePositions,
      clusterTargetsSignature,
      linkHolding,
      setLastAppliedForceSpecs,
    } = collected;

    if (!currentEnabled) {
      const layout = useSimulationStore.getState().simulationLayout;
      const generation = layout?.generation ?? useSimulationStore.getState().simulationVersion;
      globalWorkerHandleRef.current?.post({ type: "stop", generation });
      setLastAppliedForceSpecs([]);
      return;
    }

    const { forceSpecsEpoch, forceOverlaysEpoch, constraintsEpoch } = useSimulationConfigStore.getState();

    const plan = buildForceFramePlan({
      forceSpecsEpoch,
      forceOverlaysEpoch,
      constraintsEpoch,
      previousPipelineEpoch: simulationState.pipelineEpochRef.current,
      previousPipelineSignature: simulationState.pipelineSignatureRef.current,
      structureChanged: simulationState.structureChangedRef.current,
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
      dimensionality: useSimulationConfigStore.getState().dimensionality,
      projectionFrame: useSimulationConfigStore.getState().projectionFrame,
      projectionFrameEpoch: useSimulationConfigStore.getState().projectionFrameEpoch,
    });

    const layout = useSimulationStore.getState().simulationLayout;
    if (!layout) return;
    const configSnapshot = useSimulationConfigStore.getState();
    const linkWeights = linkHolding ? linkWeightsCache.get(layout, linkHolding) : null;

    const projectionLinks = (projectionRef.current as unknown as { links?: ForceLink[] } | null)?.links ?? [];
    const edgeActiveStates = buildEdgeActiveStates(projectionLinks, layout.linkCount);
    const edgeActiveSig = computeActiveStateSignature(edgeActiveStates);

    const focusState = useProjectionFocusStore.getState();
    const nodeActiveStates = buildNodeActiveStates(
      layout.nodeIds,
      focusState.mode === "hide",
      focusState.focusSet
    );
    const nodeActiveSig = nodeActiveStates ? computeActiveStateSignature(nodeActiveStates) : "all";
    const nodeActiveSigChanged = nodeActiveSig !== simulationState.lastNodeActiveSigRef.current;
    simulationState.lastNodeActiveSigRef.current = nodeActiveSig;

    const workerReheat = buildWorkerReheat(
      plan,
      nodeActiveSigChanged,
      useSimulationStore.getState().structureDelta ?? undefined,
    );

    const simulationPlan = buildPlan({
      generation: layout.generation,
      specs: plan.mergedSpecs,
    });

    postConstraints();

    const runtimeSignature = buildRuntimeSignature({
      generation: layout.generation,
      nodeCount: layout.nodeCount,
      linkCount: layout.linkCount,
      forceSpecsEpoch,
      forceOverlaysEpoch,
      constraintsEpoch,
      semanticInfluences: simulationPlan.runtimeRequirements.semanticInfluences,
      semanticInfluenceSig: buildSemanticInfluenceSignature(semanticInfluenceBySink),
      frameSignature: buildProjectionFrameSignature(configSnapshot.projectionFrame),
      edgeActiveSig,
      nodeActiveSig,
      clusterTargetsSig: clusterTargetsSignature,
      linkWeightsSig: linkWeights?.key,
    });

    const runtimeRevision = postRuntime({
      layout,
      dimensionality: configSnapshot.dimensionality,
      projectionFrame: configSnapshot.projectionFrame,
      projectionFrameEpoch: configSnapshot.projectionFrameEpoch,
      clusterTargetById: clusterNodePositions,
      semanticSinkIds: simulationPlan.runtimeRequirements.semanticInfluences,
      runtimeSignature,
      edgeActiveStates,
      nodeActiveStates,
      linkWeights,
    });

    postForcePlan({
      simulationPlan,
      reheat: workerReheat,
      runtimeSignature,
      runtimeRevision,
    });

    setLastAppliedForceSpecs(plan.mergedSpecs);
    simulationState.pipelineEpochRef.current = plan.pipelineDiff.pipelineEpoch;
    simulationState.pipelineSignatureRef.current = plan.pipelineDiff.nextPipelineSignature;
    if (plan.pipelineDiff.structureChanged) {
      simulationState.structureChangedRef.current = false;
    }
  }, [
    simulation,
    projectionRef,
    nodeScalesRef,
    brain,
    semanticEnabled,
    semanticInfluenceBySink,
    simulationState,
    postConstraints,
    postRuntime,
    buildPlan,
    postForcePlan,
  ]);

  useEffect(() => {
    simulationState.latestApplyForcesRef.current = applyForces;
  }, [applyForces, simulationState.latestApplyForcesRef]);

  return applyForces;
};
