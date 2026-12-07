import type React from "react";
import { useEffect, useRef, useState, useCallback, useTransition } from "react";
import { useShallow } from "zustand/react/shallow";

import {
  createEmptyGraphProjection,
  prepareDirectionalLinks,
} from "@/entities/brain/lib/forceGraph";
import type {
  BrainLinkAttributes,
  BrainNodeAttributes,
  GraphologyBrain,
} from "@/entities/brain/model/graphologyBrain";
import { useGraphStore , useGraphEvents } from "@/entities/brain/store";
import { useLiveReducedMotionRef } from "@/features/scene/canvas/useLiveReducedMotionRef";
import { useFoldPlanStore } from "@/features/scene/derivation/fold/foldPlanStore";
import { ArrivalSprings } from "@/features/scene/graph/view/Graph/projection/arrivalSprings";
import { applyFoldOverlay } from "@/features/scene/graph/view/Graph/projection/foldOverlay";
import {
  handleCleared,
  initialGraphProjectionSync,
  syncGraphProjectionRef,
} from "@/features/scene/graph/view/Graph/projection/graphProjectionEvents";
import { beginShownArrivals, HiddenNodes } from "@/features/scene/graph/view/Graph/projection/projectionArrivals";
import { reconcileAttributeUpdates } from "@/features/scene/graph/view/Graph/projection/projectionAttributeBatch";
import { assertTopologyVersionSynced } from "@/features/scene/graph/view/Graph/projection/projectionMutationUtils";
import { touchesProjectionStructure } from "@/features/scene/graph/view/Graph/projection/projectionNodeEvents";
import { RemovalFades } from "@/features/scene/graph/view/Graph/projection/removalFades";
import { useCoalescedCallback } from "@/shared/lib/useCoalescedCallback";
import type { GraphProjection } from "@/shared/types/graphData";

interface UseGraphProjectionResult {
  graphProjection: GraphProjection<BrainNodeAttributes, BrainLinkAttributes>;
  projectionRef: React.MutableRefObject<GraphProjection<BrainNodeAttributes, BrainLinkAttributes>>;
  brain: GraphologyBrain;
  /** What removal passes left fading as ghosts (#75); stable for the hook's life. */
  removalFades: RemovalFades;
  /** What projection passes brought in, easing in; stable for the hook's life. */
  arrivals: ArrivalSprings;
}

// Threshold for using transition on graph updates (nodes count)
const TRANSITION_THRESHOLD = 100;

export const useGraphProjection = (): UseGraphProjectionResult => {
  // Shallow comparison keeps this to a single subscription for both fields.
  const { brain, resyncEpoch } = useGraphStore(
    useShallow((state) => ({
      brain: state.brain,
      resyncEpoch: state.resyncEpoch,
    }))
  );
  // Persists across updates; mutated in-place rather than replaced.
  const projectionRef = useRef<
    GraphProjection<BrainNodeAttributes, BrainLinkAttributes>
  >(createEmptyGraphProjection());
  // React state updates only on structural changes (add/remove); attribute-only
  // changes mutate projectionRef in-place without touching this (see
  // updateProjectionState below). Initialized as a copy so React can track it.
  const [graphProjection, setGraphProjection] = useState<
    GraphProjection<BrainNodeAttributes, BrainLinkAttributes>
  >(() => ({
    nodes: [...projectionRef.current.nodes],
    links: [...projectionRef.current.links],
    structureVersion: projectionRef.current.structureVersion,
    topologyVersion: projectionRef.current.topologyVersion,
  }));
  const [, startTransition] = useTransition();
  // Removal fades (#75): each removal pass below registers what it took out, and the render draws
  // those as fading ghosts. Reduced motion (read once, then followed) turns them off.
  const reducedMotionRef = useLiveReducedMotionRef();
  const [removalFades] = useState(() => new RemovalFades({ motionReduced: () => reducedMotionRef.current }));
  // Arrivals: what a pass brings in eases in; under reduced motion, a short fade.
  const [arrivals] = useState(() => new ArrivalSprings({ motionReduced: () => reducedMotionRef.current }));
  // Which nodes the brain holds hidden: a bulk hide keeps its nodes in the projection, so showing
  // them again is seen here, not as a join.
  const [hiddenNodes] = useState(() => new HiddenNodes());

  const updateProjectionState = useCallback(() => {
    const nodeCount = projectionRef.current.nodes.length;
    const shouldUseTransition = nodeCount >= TRANSITION_THRESHOLD;

    const commitProjectionState = () => {
      assertTopologyVersionSynced(brain, projectionRef);
      // New array references trigger the re-render; individual node/link
      // object identity is preserved.
      setGraphProjection({
        nodes: [...projectionRef.current.nodes],
        links: prepareDirectionalLinks(projectionRef.current.links),
        structureVersion: projectionRef.current.structureVersion,
        topologyVersion: projectionRef.current.topologyVersion,
      });
    };

    if (shouldUseTransition) {
      startTransition(commitProjectionState);
    } else {
      commitProjectionState();
    }
  }, [brain, startTransition]);

  const reconcileContext = useCallback(
    () => ({
      brain,
      projectionRef,
      updateProjectionState,
      setGraphProjection,
      removalFades,
      arrivals,
    }),
    [brain, updateProjectionState, setGraphProjection, removalFades, arrivals]
  );

  const syncGraphProjection = useCallback(() => {
    syncGraphProjectionRef(reconcileContext());
  }, [reconcileContext]);

  // Coalesce structural adds: a bulk ingest fires one nodeAdded/edgeAdded per row, so
  // collapse the burst into one full reconcile per frame (O(N+E) instead of O(N^2)).
  const scheduleStructuralSync = useCoalescedCallback(syncGraphProjection);

  // Coalesce attribute updates the same way: a hide writes one event per edge (and per node for
  // a node's own active/isCollapsed), so collect what they touched and reconcile once per frame.
  const pendingNodesRef = useRef(new Set<string>());
  const pendingEdgesRef = useRef(new Set<string>());
  const flushAttributeUpdates = useCallback(() => {
    const nodeIds = pendingNodesRef.current;
    const edgeKeys = pendingEdgesRef.current;
    pendingNodesRef.current = new Set();
    pendingEdgesRef.current = new Set();
    reconcileAttributeUpdates(reconcileContext(), nodeIds, edgeKeys);
  }, [reconcileContext]);
  const scheduleAttributeFlush = useCoalescedCallback(flushAttributeUpdates);

  // Drops, the same way but settled in a microtask rather than a frame: a despawn (a Dataset
  // re-read with a new Mapping, or removed) drops thousands of nodes and edges one event at a
  // time, and each used to filter and recommit the whole projection (a 6k-node model ran out of
  // memory). A microtask settles them before anything renders, so the projection never holds a
  // node the brain no longer has when a frame reads it.
  const droppedNodesRef = useRef(new Set<string>());
  const droppedEdgesRef = useRef(new Set<string>());
  const dropFlushPendingRef = useRef(false);
  const flushDrops = useCallback(() => {
    dropFlushPendingRef.current = false;
    const nodeIds = droppedNodesRef.current;
    const edgeKeys = droppedEdgesRef.current;
    droppedNodesRef.current = new Set();
    droppedEdgesRef.current = new Set();
    reconcileAttributeUpdates(reconcileContext(), nodeIds, edgeKeys);
  }, [reconcileContext]);
  const flushDropsRef = useRef(flushDrops);
  flushDropsRef.current = flushDrops;
  const scheduleDropFlush = useCallback(() => {
    if (dropFlushPendingRef.current) return;
    dropFlushPendingRef.current = true;
    queueMicrotask(() => flushDropsRef.current());
  }, []);

  useEffect(() => {
    initialGraphProjectionSync(reconcileContext());
    hiddenNodes.sync(brain);
  }, [reconcileContext, hiddenNodes, brain]);

  // The fold plan changed (a press, an opened Group): its links join or leave the projection. The
  // derivation publishes it; the projection only reflects it (ticket semantra/supernodes/044).
  useEffect(
    () => useFoldPlanStore.subscribe(() => applyFoldOverlay(reconcileContext())),
    [reconcileContext]
  );

  // Forced full reconcile (e.g. after a workspace import rebuilt the scene live). Skip the
  // initial value so this only fires on an actual `requestResync()`.
  const didMountResync = useRef(false);
  useEffect(() => {
    if (!didMountResync.current) {
      didMountResync.current = true;
      return;
    }
    initialGraphProjectionSync(reconcileContext());
  }, [resyncEpoch, reconcileContext]);

  useGraphEvents({
    // Structural adds: coalesced full reconcile (see above). The join is an animation frame away,
    // so a node back while its removal ghost fades keeps the ghost's slot until then (#75).
    nodeAdded: (payload) => {
      removalFades.holdNode(String(payload.key));
      scheduleStructuralSync();
    },
    nodeDropped: (payload) => {
      droppedNodesRef.current.add(String(payload.key));
      scheduleDropFlush();
    },
    edgeAdded: scheduleStructuralSync,
    edgeDropped: (payload) => {
      droppedEdgesRef.current.add(String(payload.key));
      scheduleDropFlush();
    },
    cleared: () => {
      pendingNodesRef.current.clear();
      pendingEdgesRef.current.clear();
      droppedNodesRef.current.clear();
      droppedEdgesRef.current.clear();
      hiddenNodes.clear();
      handleCleared(reconcileContext());
    },
    // Attribute changes: batched per frame (above); cosmetic node flags never reach the projection.
    nodeAttributesUpdated: (payload) => {
      if (!touchesProjectionStructure(payload)) return;
      const nodeId = String(payload.key);
      // Shown again while its removal ghost fades: held until this frame's flush takes it in (#75).
      removalFades.holdNode(nodeId);
      hiddenNodes.note(nodeId, brain.graph.getNodeAttribute(nodeId, "active") !== false);
      pendingNodesRef.current.add(nodeId);
      scheduleAttributeFlush();
    },
    edgeAttributesUpdated: (payload) => {
      pendingEdgesRef.current.add(String(payload.key));
      scheduleAttributeFlush();
    },
    // A bulk write that shows nodes (derivation un-hiding a Group, a filter, an opened fold) may
    // show nodes the projection never took in, because they were hidden when it first read the
    // brain: the coalesced full reconcile adds every shown node it lacks, and their links.
    eachNodeAttributesUpdated: (payload) => {
      const hinted = payload.hints?.attributes;
      // A bulk show (a Timeline step) left its nodes in the projection: they arrive from here.
      if (arrivals.isOn() && (!hinted || hinted.includes("active"))) {
        beginShownArrivals(reconcileContext(), hiddenNodes.sync(brain));
      }
      if (!hinted || hinted.includes("active") || hinted.includes("isCollapsed")) scheduleStructuralSync();
    },
    eachEdgeAttributesUpdated: (payload) => {
      const hinted = payload.hints?.attributes;
      if (!hinted || hinted.includes("active")) scheduleStructuralSync();
    },
  });

  return {
    graphProjection,
    projectionRef,
    brain,
    removalFades,
    arrivals,
  };
};
