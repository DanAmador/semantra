import { isEntityDimmed } from "@semantra/core";
import {
  useCallback,
  useEffect,
  useRef,
  type MutableRefObject,
} from "react";

import { DEFAULT_NODE_STYLES } from "../Nodes/nodeConstants";

import type { NodeGeometryApi, EdgeGeometryApi } from "./types";
import { useGraphFramePipeline } from "./useGraphFramePipeline";
import { useLabelVisualSync } from "./useLabelVisualSync";
import { useSalienceSync } from "./useSalienceSync";

import type {
  BrainNodeAttributes,
} from "@/entities/brain/model/graphologyBrain";
import { useGraphStore, useGraphEvents } from "@/entities/brain/store";
import { useHoverStore } from "@/entities/brain/store/hoverStore";
import { renderQueue } from "@/features/scene/canvas/render/renderQueue";
import { foldLinkFlags } from "@/features/scene/derivation/fold/foldLinkFlags";
import { foldLinkById } from "@/features/scene/derivation/fold/foldLinkHover";
import { isFoldLinkId } from "@/features/scene/derivation/fold/foldPlan";
import { foldPlanOf, useFoldPlanStore } from "@/features/scene/derivation/fold/foldPlanStore";
import { useGraphProjectionRuntime } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { useGraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { useGraphVisualRuntime } from "@/features/scene/graph/runtime/GraphVisualRuntime";
import { useGraphVisualStyleStore } from "@/features/scene/graph/style/graphVisualStyleStore";
import { lookedNodeStyle } from "@/features/scene/graph/style/sceneLook";
import type { NodeObject } from "@/shared/types/graphData";
import type { GraphVisualState } from "@/shared/types/visualState";

interface GraphFrameSyncProps {
  nodeApiRef: MutableRefObject<NodeGeometryApi | null>;
  edgeApiRef: MutableRefObject<EdgeGeometryApi | null>;
}

export const GraphFrameSync = ({
  nodeApiRef,
  edgeApiRef,
}: GraphFrameSyncProps) => {
  const { nodePositionVersionRef } = useGraphRenderRuntime();
  const { renderedEdgeTopologyVersionRef, removalFades, arrivals } = useGraphProjectionRuntime();
  const { accumulatorRef } = useGraphVisualRuntime();
  const { brain } = useGraphStore();

  const {
    applyLabelVisualState,
    removeNodeLabelVisual,
    clearLabelVisuals,
  } = useLabelVisualSync({
    accumulatorRef,
    brain,
  });

  // Paints centrality-driven salience (top-K pagerank hubs) as a node-scale multiplier
  // consumed in writeNodeInstance; recomputes only on structural change.
  useSalienceSync({ brain });

  const lookRef = useRef(useGraphVisualStyleStore.getState().look);

  useEffect(() => {
    return useGraphVisualStyleStore.subscribe((state) => {
      lookRef.current = state.look;
    });
  }, []);

  // Node style with lerped values from the accumulator. Projection dim/hide and path-gesture
  // dim/highlight land in brain attrs via the main derivation pass, so this reads no
  // interaction store; the node's visual state already reflects them. The states are the
  // renderer's own (`DEFAULT_NODE_STYLES`); the Scene look's settings scale whatever they give
  // (`sceneLook.ts`), after the lerp, so a state change still animates under any look.
  const getNodeStyle = useCallback(
    (node: NodeObject<BrainNodeAttributes>) => {
      const nodeId = String(node.id);
      const accumulator = accumulatorRef.current;
      const state = accumulator.getNodeVisualState(nodeId);
      const baseStyle = DEFAULT_NODE_STYLES[state];

      const { opacity, sizeMultiplier } = lookedNodeStyle(
        {
          opacity: accumulator.getNodeValue(nodeId, "opacity") ?? baseStyle.opacity,
          sizeMultiplier: accumulator.getNodeValue(nodeId, "sizeMultiplier") ?? baseStyle.sizeMultiplier ?? 1,
        },
        lookRef.current,
        typeof node.type === "string" ? node.type : null
      );
      const labelScale =
        accumulator.getNodeValue(nodeId, "labelScale") ??
        baseStyle.labelScale ??
        0;
      const emissive =
        accumulator.getNodeValue(nodeId, "emissive") ?? baseStyle.emissive ?? 0;

      return {
        opacity,
        emissive,
        sizeMultiplier,
        labelScale,
        // A stop of a shown path wears the signal ring (#236).
        ring: accumulator.isNodePathStop(nodeId) ? 1 : 0,
        state: state as GraphVisualState,
      };
    },
    [accumulatorRef]
  );

  useEffect(() => {
    return useGraphVisualStyleStore.subscribe((state, previousState) => {
      const lookChanged = state.look !== previousState.look;
      const typeColorsChanged = state.typeColors !== previousState.typeColors;
      if (!lookChanged && !typeColorsChanged) return;

      accumulatorRef.current.resetNodeStyleValues();
      nodeApiRef.current?.markVisualStyleDirty();
      renderQueue.requestFrame("visual-style-change");
    });
  }, [accumulatorRef, nodeApiRef]);

  const syncEdgeStateFromExtremities = useCallback((edgeKey: string) => {
    const graph = brain.graph;
    if (graph.hasEdge(edgeKey)) {
      const sourceId = String(graph.source(edgeKey));
      const targetId = String(graph.target(edgeKey));
      const sourceAttrs = graph.getNodeAttributes(sourceId);
      const targetAttrs = graph.getNodeAttributes(targetId);

      // Projection dim/hide arrives through the endpoints' brain attributes (main
      // derivation pass); no focus-store branch here.
      const sourceHidden = (sourceAttrs?.active as boolean | undefined) === false;
      const targetHidden = (targetAttrs?.active as boolean | undefined) === false;
      const isHidden = sourceHidden || targetHidden;

      // Path-gesture dim arrives through the endpoints' brain `isDimmed` attribute too.
      const sourceDimmed = isEntityDimmed(sourceAttrs);
      const targetDimmed = isEntityDimmed(targetAttrs);
      const isDimmed = sourceDimmed || targetDimmed;

      // A link that arrives already on a path's route (#231) starts in the path look.
      const isPath = graph.getEdgeAttribute(edgeKey, "isPath") === true;

      accumulatorRef.current.updateEdgeInteractionState(edgeKey, {
        isHidden,
        isDimmed,
        isPath,
      });
    }
  }, [brain, accumulatorRef]);

  // Bulk interaction paints via `brain.updateEachNode` fire one `eachNodeAttributesUpdated`,
  // not the per-node event the accumulator listens to below, so a bulk clear never reached it
  // and styles stayed stuck. Fix: re-read the brain's current truth for every node on any bulk
  // paint; `mergeInteractionFlags` no-ops unchanged nodes. Microtask-coalesced.
  const reconcilePendingRef = useRef(false);
  const reconcileNodeInteractionState = useCallback(() => {
    if (reconcilePendingRef.current) return;
    reconcilePendingRef.current = true;
    queueMicrotask(() => {
      reconcilePendingRef.current = false;
      const accumulator = accumulatorRef.current;
      brain.graph.forEachNode((id, rawAttrs) => {
        const attrs = rawAttrs as unknown as Record<string, unknown>;
        accumulator.updateNodeInteractionState(String(id), {
          isHovered: attrs.isHovered === true,
          isDimmed: isEntityDimmed(attrs),
          isHighlighted: attrs.isHighlighted === true,
          isPreviewed: attrs.isPreviewed === true,
          isActive: attrs.isActive === true,
          isHidden: attrs.active === false,
          isPathStop: attrs.isPathStop === true,
        });
      });
      renderQueue.requestFrame("node-interaction-reconcile");
    });
  }, [accumulatorRef, brain]);

  // Same bulk-paint gap as nodes, for edges: `brain.updateEachEdge` fires one
  // `eachEdgeAttributesUpdated`, not the per-edge event below, so re-read the brain's
  // current truth for every edge (own attrs + endpoint-derived hidden/dimmed).
  const reconcileEdgePendingRef = useRef(false);
  const foldLinkIdsRef = useRef<ReadonlySet<string>>(new Set());
  const reconcileEdgeInteractionState = useCallback(() => {
    if (reconcileEdgePendingRef.current) return;
    reconcileEdgePendingRef.current = true;
    queueMicrotask(() => {
      reconcileEdgePendingRef.current = false;
      const accumulator = accumulatorRef.current;
      const graph = brain.graph;
      graph.forEachEdge((edgeKey, rawAttrs, source, target) => {
        const attrs = rawAttrs as unknown as Record<string, unknown>;
        const sourceAttrs = graph.getNodeAttributes(source) as
          | Record<string, unknown>
          | undefined;
        const targetAttrs = graph.getNodeAttributes(target) as
          | Record<string, unknown>
          | undefined;
        const endpointHidden =
          sourceAttrs?.active === false || targetAttrs?.active === false;
        const endpointDimmed =
          sourceAttrs?.isDimmed === true || targetAttrs?.isDimmed === true;
        accumulator.updateEdgeInteractionState(String(edgeKey), {
          isHidden: attrs.active === false || endpointHidden,
          isActive: attrs.isActive === true,
          isHovered: attrs.isHovered === true,
          isPreviewed: attrs.isPreviewed === true,
          isHighlighted: attrs.isHighlighted === true,
          isDimmed: attrs.isDimmed === true || endpointDimmed,
          isPath: attrs.isPath === true,
        });
      });
      // The fold links are not brain edges: their state is read from the hubs and source links
      // they stand for, and the ones that left the plan are let go.
      const foldLinks = foldPlanOf(brain).links;
      const present = new Set<string>();
      const hoveredEdgeKeys = useHoverStore.getState().hoveredEdgeKeys;
      for (const link of foldLinks) {
        present.add(link.id);
        accumulator.updateEdgeInteractionState(link.id, foldLinkFlags(link, graph, hoveredEdgeKeys));
      }
      for (const id of foldLinkIdsRef.current) if (!present.has(id)) accumulator.removeEdge(id);
      foldLinkIdsRef.current = present;
      renderQueue.requestFrame("edge-interaction-reconcile");
    });
  }, [accumulatorRef, brain]);

  // A new fold plan changes which fold links there are and how they look.
  useEffect(
    () =>
      useFoldPlanStore.subscribe(() => {
        reconcileEdgeInteractionState();
        reconcileNodeInteractionState();
        // A hub is drawn larger by the members it holds: the sizes are written again.
        nodeApiRef.current?.markVisualStyleDirty();
        renderQueue.requestFrame("fold-plan");
      }),
    [reconcileEdgeInteractionState, reconcileNodeInteractionState, nodeApiRef]
  );

  // The pointer on a fold link: it is no brain edge, so no attribute change tells anyone. Only the
  // fold links that gained or lost the hover are restated (a full reconcile walks every edge).
  useEffect(
    () =>
      useHoverStore.subscribe((state, previous) => {
        if (state.hoveredEdgeKeys === previous.hoveredEdgeKeys) return;
        const changed = new Set<string>();
        for (const keys of [state.hoveredEdgeKeys, previous.hoveredEdgeKeys]) {
          for (const key of keys) if (isFoldLinkId(key)) changed.add(key);
        }
        if (changed.size === 0) return;
        const accumulator = accumulatorRef.current;
        for (const id of changed) {
          const link = foldLinkById(brain, id);
          if (link) accumulator.updateEdgeInteractionState(id, foldLinkFlags(link, brain.graph, state.hoveredEdgeKeys));
        }
        renderQueue.requestFrame("edge-interaction-reconcile");
      }),
    [accumulatorRef, brain]
  );

  useGraphEvents({
    nodeAdded: ({ key }) => {
      const nodeId = String(key);
      // Back while its removal ghost fades (#75): it takes the ghost's slot and shows at once where
      // it was, which is where the simulation seeds it too, so it needs no fade-in. (The
      // projection holds the ghost until it takes the node in, `RemovalFades.holdNode`.)
      const returning = removalFades?.isFadingNode(nodeId) === true;
      nodeApiRef.current?.nodeAdded(nodeId);
      if (!returning) {
        // Queue a 0->1 opacity fade-in so the node appears only after physics settles it near
        // its spawn position (hidden -> default leaves a single pending opacity lerp).
        accumulatorRef.current.updateNodeInteractionState(nodeId, { isHidden: true });
        accumulatorRef.current.updateNodeInteractionState(nodeId, { isHidden: false });
      }
      renderQueue.requestFrame("node-added");
    },
    edgeAdded: ({ key }) => {
      const edgeKey = String(key);
      // Initialize with hidden first to trigger fade-in or let transition work if not hidden
      accumulatorRef.current.updateEdgeInteractionState(edgeKey, { isHidden: true });
      syncEdgeStateFromExtremities(edgeKey);
      renderQueue.requestFrame("edge-added");
    },
    nodeAttributesUpdated: (payload) => {
      accumulatorRef.current.queueNodeChange(payload);
      renderQueue.requestFrame("node-attributes-updated");
    },
    // Only re-sync when hinted attributes include an interaction flag; pure
    // topology/label bulk writes don't touch visual state.
    eachNodeAttributesUpdated: (payload) => {
      const hinted = payload.hints?.attributes as readonly string[] | undefined;
      const touches = (attr: string) => !hinted || hinted.includes(attr);
      if (
        touches("isHovered") ||
        touches("isDimmed") ||
        touches("isHighlighted") ||
        touches("isPreviewed") ||
        touches("isActive") ||
        touches("isPathStop") ||
        touches("active")
      ) {
        reconcileNodeInteractionState();
      }
    },
    // Mirror of the node case; per-edge `edgeAttributesUpdated` never fires for `updateEachEdge`.
    eachEdgeAttributesUpdated: (payload) => {
      const hinted = payload.hints?.attributes as readonly string[] | undefined;
      const touches = (attr: string) => !hinted || hinted.includes(attr);
      if (
        touches("isHovered") ||
        touches("isDimmed") ||
        touches("isHighlighted") ||
        touches("isPreviewed") ||
        touches("isActive") ||
        touches("isPath") ||
        touches("active")
      ) {
        reconcileEdgeInteractionState();
      }
    },
    edgeAttributesUpdated: (payload) => {
      accumulatorRef.current.queueEdgeChange(payload);
      renderQueue.requestFrame("edge-attributes-updated");
    },
    nodeDropped: ({ key }) => {
      // With removal fades on (#75), the next frame's slot reconcile lets the slot go, or keeps it
      // as a fading ghost when the projection's removal pass registered one; releasing it here
      // would lose the spot and look the ghost fades from.
      if (!removalFades?.isOn()) nodeApiRef.current?.nodeRemoved(String(key));
      accumulatorRef.current.removeNode(String(key));
      removeNodeLabelVisual(String(key));
      renderQueue.requestFrame("node-dropped");
    },
    edgeDropped: ({ key }) => {
      accumulatorRef.current.removeEdge(String(key));
      renderQueue.requestFrame("edge-dropped");
    },
    cleared: () => {
      nodeApiRef.current?.clearNodes();
      accumulatorRef.current.clear();
      clearLabelVisuals();
      renderQueue.requestFrame("cleared");
    },
  });
  useGraphFramePipeline({
    accumulatorRef,
    nodeApiRef,
    edgeApiRef,
    nodePositionVersionRef,
    renderedEdgeTopologyVersionRef,
    getNodeStyle,
    applyLabelVisualState,
    removalFades,
    arrivals,
  });

  return null;
};
