import { useEffect, useRef } from "react";
import { useShallow } from "zustand/react/shallow";

import { useGraphEvents, useGraphStore } from "@/entities/brain/store";
import { useQueryProjection } from "@/entities/query/lib/useQueryProjection";
import { useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";
import { onGroupingAlgorithmReady } from "@/features/scene/derivation/groupings/groupingAlgorithmResults";
import { useGraphProjectionRuntime } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { pinnedNodeIdsIn } from "@/features/scene/graph/simulation/hooks/controllers/simulationConstraintController";
import { useSimulationTopologyController } from "@/features/scene/graph/simulation/hooks/controllers/useSimulationTopologyController";
import { useDragConstraintPosting } from "@/features/scene/graph/simulation/hooks/posting/useDragConstraintPosting";
import { useGravitySinkDragForcePosting } from "@/features/scene/graph/simulation/hooks/posting/useGravitySinkDragForcePosting";
import { useProjectionFocusForcePosting } from "@/features/scene/graph/simulation/hooks/posting/useProjectionFocusForcePosting";
import { useSimulationControllers } from "@/features/scene/graph/simulation/hooks/useSimulationControllers";
import type { SimulationForceRefs } from "@/features/scene/graph/simulation/hooks/useSimulationState";
import { onDatasetPlacesReady } from "@/features/scene/graph/simulation/lib/datasetPlaces";
import { selectArrangeLineKey } from "@/features/scene/graph/simulation/lib/hierarchy/arrangeLayout";
import {
  algorithmResultMovesLayout,
  followedLayoutKey,
  selectClusterLineKey,
} from "@/features/scene/graph/simulation/lib/hierarchy/clusterGrouping";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { requestAnimationFrame } from "@/shared/lib/timers";
import { useCoalescedCallback } from "@/shared/lib/useCoalescedCallback";
import { useSimulationConfigStore } from "@/shared/store";

export interface SimulationEffectsOptions {
  simulationState: SimulationForceRefs;
}

/** Subscribes to Graphology store mutations, projection selection limits, drag
 *  events, and initial worker warmup/kickoffs. */
export const useSimulationEffects = ({
  simulationState,
}: SimulationEffectsOptions) => {
  const pendingReheatRef = useRef(false);

  const { simulationTopologyVersionRef } = useGraphProjectionRuntime();
  const simulationTopologyVersion = simulationTopologyVersionRef.current;

  const { enabled, layoutMode, updateSimulationVersion, simulationLayout } =
    useSimulationStore(
      useShallow((state) => ({
        enabled: state.enabled,
        layoutMode: state.layoutMode,
        updateSimulationVersion: state.updateSimulationVersion,
        simulationLayout: state.simulationLayout,
      })),
    );

  const { forceSpecsEpoch, constraintsEpoch, forceOverlaysEpoch } =
    useSimulationConfigStore(
      useShallow((state) => ({
        forceSpecsEpoch: state.forceSpecsEpoch,
        constraintsEpoch: state.constraintsEpoch,
        forceOverlaysEpoch: state.forceOverlaysEpoch,
      })),
    );
  const isDragActive = useSimulationConfigStore((state) => state.isDragActive);
  const isGravitySinkDragActive = useSimulationConfigStore((state) => state.isGravitySinkDragActive);

  // Semantic scores arrive async; the worker's semantic force closes over buffers
  // posted at creation, so new scores must trigger a re-post + re-apply or sinks stop pulling.
  const semanticEntries = useSemanticQueryResultStore((state) => state.entries);

  const { postConstraints } = useSimulationControllers(simulationState);

  const applyForces = () => {
    simulationState.latestApplyForcesRef.current?.();
  };

  // Apply forces on worker setup or simulation configuration/layout switches
  useEffect(() => {
    const simulationChanged = simulationState.prevSimulationRef.current !== simulationLayout;
    const simulationCreated = simulationState.prevSimulationRef.current === null && simulationLayout !== null;

    if (simulationCreated || simulationChanged) {
      applyForces();
    }
    simulationState.prevSimulationRef.current = simulationLayout;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `applyForces` intentionally excluded: this effect re-applies forces only when the motion is started anew, invoking the latest applyForces via closure.
  }, [simulationLayout, simulationState.prevSimulationRef]);

  // Apply forces when pipeline inputs or settings epoch changes.
  useEffect(() => {
    applyForces();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `applyForces` intentionally excluded: this effect re-applies forces only when the listed pipeline/epoch inputs change; depending on applyForces' identity would re-apply on every render.
  }, [
    enabled,
    layoutMode,
    forceSpecsEpoch,
    constraintsEpoch,
    forceOverlaysEpoch,
    semanticEntries,
  ]);

  // Tree, Force and Real places arrange by the Arrange Grouping (#124), and Cluster by the Arrange
  // line or else the Outline one (#116): when the line they lay out by changes (another line takes
  // the switch, its keys change, or the switch goes off), rebuild the targets and wake the layout.
  // The layout re-runs, so the nodes a drag held rejoin it (#109).
  const arrangeLineKey = useQueryProjection(selectArrangeLineKey);
  const clusterLineKey = useQueryProjection(selectClusterLineKey);
  const lastLineKeysRef = useRef({ arrange: arrangeLineKey, cluster: clusterLineKey });
  // The Groups the layout follows as last applied (`followedLayoutKey`), kept current as the line
  // or the mode changes: a Grouping result landing wakes the layout only when it changes them.
  const followedLayoutKeyRef = useRef<string | null>(null);
  useEffect(() => {
    followedLayoutKeyRef.current = followedLayoutKey(layoutMode);
    const last = lastLineKeysRef.current;
    lastLineKeysRef.current = { arrange: arrangeLineKey, cluster: clusterLineKey };
    const changed =
      layoutMode === "cluster"
        ? last.cluster !== clusterLineKey
        : last.arrange !== arrangeLineKey &&
          (layoutMode === "tree" || layoutMode === "force" || layoutMode === "placed");
    if (!changed) return;
    useSimulationConfigStore.getState().releaseHeldNodes();
    applyForces();
    useSimulationStore.getState().pulseSimulation("arrange-changed", { alpha: 0.5, alphaTarget: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `applyForces` intentionally excluded: re-apply only when the line the layout follows changes, invoking the latest applyForces via closure.
  }, [arrangeLineKey, clusterLineKey, layoutMode]);

  // The group cohesion knob (#116): re-apply the scaled pull and wake the layout a little, so a
  // drag of the knob visibly tightens or loosens the Groups. The Groups are pulled anew, so the
  // nodes a drag held rejoin them (#109).
  const groupCohesion01 = useSimulationConfigStore((state) => state.groupCohesion01);
  const lastGroupCohesionRef = useRef(groupCohesion01);
  useEffect(() => {
    if (lastGroupCohesionRef.current === groupCohesion01) return;
    lastGroupCohesionRef.current = groupCohesion01;
    if (layoutMode !== "cluster" && layoutMode !== "force") return;
    useSimulationConfigStore.getState().releaseHeldNodes();
    applyForces();
    useSimulationStore.getState().pulseSimulation("cohesion-changed", { alpha: 0.3, alphaTarget: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `applyForces` intentionally excluded: re-apply only when the knob moves, invoking the latest applyForces via closure.
  }, [groupCohesion01]);

  // Height by (semantra/obsidian-demo/145): re-apply the y pull and wake the layout, so the nodes
  // move to their bands, or back to the layout's own height when it goes off.
  const heightBy = useSimulationConfigStore((state) => state.heightBy);
  const lastHeightByRef = useRef(heightBy);
  useEffect(() => {
    if (lastHeightByRef.current === heightBy) return;
    lastHeightByRef.current = heightBy;
    useSimulationConfigStore.getState().releaseHeldNodes();
    applyForces();
    useSimulationStore.getState().pulseSimulation("height-by-changed", { alpha: 0.6, alphaTarget: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `applyForces` intentionally excluded: re-apply only when the option changes, invoking the latest applyForces via closure.
  }, [heightBy]);

  // Real-time posting updates during drags to keep layout fluid
  useDragConstraintPosting(postConstraints);
  useGravitySinkDragForcePosting(applyForces);

  useEffect(() => {
    applyForces();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `applyForces` intentionally excluded: re-apply only on drag-state transitions, invoking the latest applyForces via closure.
  }, [isDragActive, isGravitySinkDragActive]);

  useProjectionFocusForcePosting(applyForces);

  // Real places are laid out off the main thread: when a layout lands, re-apply the forces and
  // wake the layout, so nodes spring to their places (they are never moved there outright).
  useEffect(
    () =>
      onDatasetPlacesReady(() => {
        applyForces();
        useSimulationStore.getState().pulseSimulation("places-ready", { alpha: 0.6, alphaTarget: 0 });
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `applyForces` reads the latest forces through a ref.
    []
  );

  // A hide flips `active` on thousands of nodes and edges, one event each: rebuild the forces
  // once per frame, not once per event.
  const applyForcesOncePerFrame = useCoalescedCallback(applyForces);
  // Asked for after the forces, so it runs after them in the same frame: the layout wakes toward
  // the new targets.
  const pulseGroupingReadyOncePerFrame = useCoalescedCallback(() => {
    useSimulationStore.getState().pulseSimulation("grouping-ready", { alpha: 0.5, alphaTarget: 0 });
  });

  // A Grouping algorithm's result lands off the main thread too (#126). Only a result that changes
  // the Groups the layout follows moves it (a failure, an older answer, or a result for another
  // line or scope, a switched-off line's count say, leaves the Scene still): then the layout
  // re-runs, so held nodes rejoin it (#109), the forces are re-applied with the frame's other
  // force work, and the layout wakes.
  useEffect(
    () =>
      onGroupingAlgorithmReady((algorithm, landed) => {
        const mode = useSimulationStore.getState().layoutMode;
        if (!landed || !algorithmResultMovesLayout(mode, algorithm)) return;
        const key = followedLayoutKey(mode);
        if (key === followedLayoutKeyRef.current) return;
        followedLayoutKeyRef.current = key;
        useSimulationConfigStore.getState().releaseHeldNodes();
        applyForcesOncePerFrame();
        pulseGroupingReadyOncePerFrame();
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- both callbacks are stable coalescers that run the latest closures.
    []
  );

  // Pins are query-derived: derivation paints `isPinned` in one bulk write on every recompute (a
  // hover included), so the pinned set is compared with the last one, once per frame, and only a
  // change is posted. An unpinned node rejoins the layout, so a hold it had under the pin goes with
  // it (#109), however the pin went (Unpin, its Pin query switched off or removed).
  const pinnedNodeIdsRef = useRef<ReadonlySet<string>>(new Set());
  const syncPinsOncePerFrame = useCoalescedCallback(() => {
    const pinned = pinnedNodeIdsIn(useGraphStore.getState().brain);
    const last = pinnedNodeIdsRef.current;
    if (pinned.size === last.size && [...pinned].every((nodeId) => last.has(nodeId))) return;
    pinnedNodeIdsRef.current = pinned;
    const unpinned = [...last].filter((nodeId) => !pinned.has(nodeId));
    if (unpinned.length > 0) useSimulationConfigStore.getState().releaseHeldNodes(unpinned);
    postConstraints();
    useSimulationStore.getState().pulseSimulation("pin-changed", {
      alpha: 0.15,
      alphaTarget: 0,
    });
  });

  useGraphEvents({
    structuralChange: (payload) => {
      if (payload.type === "activeChanged") {
        applyForcesOncePerFrame();
        if (!pendingReheatRef.current) {
          pendingReheatRef.current = true;
          requestAnimationFrame(() => {
            pendingReheatRef.current = false;
            useSimulationStore.getState().pulseSimulation("active-changed", {
              alpha: 0.05,
              alphaTarget: 0,
            });
          });
        }
      }
    },
    nodeAttributesUpdated: (payload) => {
      if (payload.attributes && "isPinned" in payload.attributes) syncPinsOncePerFrame();
    },
    eachNodeAttributesUpdated: (payload) => {
      const hinted = payload.hints?.attributes;
      if (!hinted || hinted.includes("isPinned")) syncPinsOncePerFrame();
    },
  });

  useSimulationTopologyController({
    simulationTopologyVersion,
    updateSimulationVersion,
    simulationState,
  });
};
