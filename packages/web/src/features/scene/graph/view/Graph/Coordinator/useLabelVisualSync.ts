import { useCallback, useEffect, useRef, type MutableRefObject } from "react";


import type { AttributeAccumulator } from "./AttributeAccumulator";
import type { NodeUpdateBatch } from "./types";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { NodeAttributesUpdatedPayload } from "@/entities/brain/store/graphEventDispatcher";
import { foldHubLabelOf } from "@/features/scene/derivation/fold/foldHubLabel";
import { useFoldPlanStore } from "@/features/scene/derivation/fold/foldPlanStore";
import { useStoreSubscriptions } from "@/shared/hooks/useStoreSubscriptions";
import {
  useLabelStore,
  type LabelDiffEntry,
} from "@/shared/store/labelStore";

/** Whether a `nodeAttributesUpdated` payload changes the node's `label`, to gate label
 * reconciliation so non-label writes don't trigger it. Kept broad rather than wrong for
 * payload shapes that only carry full new attributes. */
export const attributeUpdateTouchesLabel = (
  payload: NodeAttributesUpdatedPayload
): boolean => {
  switch (payload.type) {
    case "set":
    case "remove":
      return payload.name === "label";
    case "merge":
      return "label" in (payload.data ?? {});
    case "update":
    case "replace":
      return "label" in (payload.attributes ?? {});
    default:
      return false;
  }
};

/**
 * The text a node's label shows: a folded Group's hub reads its Group's name and member count
 * (ticket semantra/supernodes/045), any other node its own label, else its id.
 */
export const labelTextFor = (brain: GraphologyBrain, nodeId: string): string =>
  foldHubLabelOf(brain, nodeId) ?? brain.getNodeLabel(nodeId) ?? nodeId;

interface UseLabelVisualSyncOptions {
  accumulatorRef: MutableRefObject<AttributeAccumulator>;
  brain: GraphologyBrain;
}

const scheduleMicrotask = (callback: () => void) => {
  if (typeof queueMicrotask === "function") {
    queueMicrotask(callback);
    return;
  }
  void Promise.resolve().then(callback);
};

// Pure diff-applier over the single desired-label set published as `derivationLabelNodeIds`; maps ids to text and applyDiffs against live graph membership, no private snapshot.
export const useLabelVisualSync = ({
  accumulatorRef: _accumulatorRef,
  brain,
}: UseLabelVisualSyncOptions) => {
  const mountedRef = useRef(true);
  const pendingRef = useRef(false);
  const reconcileRef = useRef<() => void>(() => undefined);

  const getLabelText = useCallback((nodeId: string) => labelTextFor(brain, nodeId), [brain]);

  const reconcile = useCallback(() => {
    const labelState = useLabelStore.getState();
    const desiredIds = useLabelStore.getState().derivationLabelNodeIds;

    const upserts = new Map<string, LabelDiffEntry>();
    // Membership is the live graph, evaluated per label at reconcile time; no snapshot to drift.
    desiredIds.forEach((nodeId) => {
      if (brain.graph.hasNode(nodeId)) {
        upserts.set(nodeId, { text: getLabelText(nodeId) });
      }
    });

    const removals = new Set<string>();
    labelState.labels.forEach((_, nodeId) => {
      if (!upserts.has(nodeId)) removals.add(nodeId);
    });

    labelState.applyDiff(upserts, removals);
  }, [brain, getLabelText]);

  reconcileRef.current = reconcile;

  const scheduleReconcile = useCallback(() => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    scheduleMicrotask(() => {
      pendingRef.current = false;
      if (!mountedRef.current) return;
      reconcileRef.current();
    });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useStoreSubscriptions([
    () =>
      useLabelStore.subscribe((state, prevState) => {
        if (
          state.showLabels !== prevState.showLabels ||
          state.clearGeneration !== prevState.clearGeneration
        ) {
          scheduleReconcile();
        }
      }),
    () =>
      useLabelStore.subscribe((state, prevState) => {
        if (state.derivationLabelNodeIds !== prevState.derivationLabelNodeIds) {
          scheduleReconcile();
        }
      }),
    // A hub's label reads its Group's name and count, which a new fold plan changes.
    () => useFoldPlanStore.subscribe((state, prevState) => {
      if (state.plan !== prevState.plan) scheduleReconcile();
    }),
  ]);

  useEffect(() => {
    // Topology events only trigger a reconcile; membership is read live from the graph.
    const onTopologyChanged = () => scheduleReconcile();
    // Reconcile only when the changed attribute is `label`; ignore high-frequency
    // hover/visual-state updates.
    const onAttrUpdated = (payload: NodeAttributesUpdatedPayload) => {
      if (attributeUpdateTouchesLabel(payload)) scheduleReconcile();
    };
    brain.on("nodeAdded", onTopologyChanged);
    brain.on("nodeDropped", onTopologyChanged);
    brain.on("cleared", onTopologyChanged);
    brain.on("nodeAttributesUpdated", onAttrUpdated);
    scheduleReconcile();
    return () => {
      brain.off("nodeAdded", onTopologyChanged);
      brain.off("nodeDropped", onTopologyChanged);
      brain.off("cleared", onTopologyChanged);
      brain.off("nodeAttributesUpdated", onAttrUpdated);
    };
  }, [brain, scheduleReconcile]);

  return {
    applyLabelVisualState: (_nodeBatch: NodeUpdateBatch) => undefined,
    removeNodeLabelVisual: (_nodeId: string) => scheduleReconcile(),
    clearLabelVisuals: () => {
      useLabelStore.getState().clear();
      scheduleReconcile();
    },
  };
};
