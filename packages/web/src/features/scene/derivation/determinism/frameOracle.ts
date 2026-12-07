/**
 * The determinism oracle: `deriveExpectedFrame` recomputes the painter-input
 * frame fresh, compared against `captureActualFrame` (built incrementally in
 * production). Any divergence is a real bug — never edit this file to pass a test.
 */

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { selectActionBindings } from "@/entities/query/model/actionBindingSelectors";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { effectiveLabelsEnabled } from "@/entities/query/model/queryLabelVisibility";
import type { ActionBinding, Query } from "@/entities/query/model/unifiedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import {
  getActiveEdgeKeys,
  getActiveNodeIds,
} from "@/features/interaction/state/selectionStore";
import { evaluateTraversal } from "@/features/scene/derivation/evaluateTraversal";
import { withHubs } from "@/features/scene/derivation/fold/foldSync";
import { clearPipelineCache } from "@/features/scene/derivation/pipelineResolvers";
import { getTransientQueries } from "@/features/scene/derivation/systemQueries";
import { readBooleanAttr } from "@/shared/lib/graphAttrHelpers";
import { useLabelStore } from "@/shared/store/labelStore";

/** The painter-input boolean attributes the invariant covers. */
export const NODE_ATTRS = [
  "active",
  "isDimmed",
  "isHighlighted",
  "isActive",
  "isHovered",
  "isPreviewed",
  "isPathStop",
] as const;
export const EDGE_ATTRS = [
  "active",
  "isActive",
  "isHovered",
  "isDimmed",
  "isHighlighted",
  "isPreviewed",
  "isPath",
] as const;

export type NodeAttrRecord = Record<(typeof NODE_ATTRS)[number], boolean>;
export type EdgeAttrRecord = Record<(typeof EDGE_ATTRS)[number], boolean>;

export interface Frame {
  nodeAttrs: Map<string, NodeAttrRecord>;
  edgeAttrs: Map<string, EdgeAttrRecord>;
  /** Which node ids carry a text label (the complete label set). */
  labelNodeIds: Set<string>;
}

export interface AssembledQuerySet {
  /** Persisted queries followed by the active transient system queries. */
  queries: Query[];
  /** Gated bindings (user label bindings filtered by per-query visibility). */
  bindings: ActionBinding[];
}

/**
 * Replicates `useDerivationSync.recompute`'s query assembly (persisted +
 * transient queries, user label bindings gated by visibility) — the oracle
 * and audit both run over this "query set at tick t".
 */
export const assembleQuerySet = (brain: GraphologyBrain): AssembledQuerySet => {
  const queries = useNamedQueryStore.getState().queries;
  const bindings = selectActionBindings(queries);
  const transient = getTransientQueries(brain);

  const allQueries: Query[] = [...queries, ...transient.map((t) => t.query)];
  const allQueriesForVisibility = allQueries as NamedQuery[];
  const gatedBindings = [...bindings, ...transient.map((t) => t.binding)].filter(
    (binding) => {
      if (binding.action !== "label") return true;
      if (binding.origin === "system") return true;
      return effectiveLabelsEnabled(binding.queryId, allQueriesForVisibility);
    }
  );

  return { queries: allQueries, bindings: gatedBindings };
};

/**
 * The fresh, cache-free expected frame for the current (Topology, QuerySet).
 * Mirrors every painter decision in `useDerivationSync.recompute` +
 * `useLabelVisualSync.reconcile`, but read straight from current inputs.
 */
export const deriveExpectedFrame = (
  brain: GraphologyBrain,
  queries: Query[],
  bindings: ActionBinding[]
): Frame => {
  clearPipelineCache();
  const res = evaluateTraversal(brain, bindings, queries);

  // A hidden member's hovered, selected, path-stop and label state lights its hub, as the
  // derivation paints it (`withHubs`); dimming is not mapped.
  const activeNodeIds = withHubs(brain, new Set(getActiveNodeIds()));
  const activeEdgeKeys = getActiveEdgeKeys();
  const hoveredNodeIds = withHubs(brain, res.hoveredNodeIds);
  const pathStopNodeIds = withHubs(brain, res.pathStopNodeIds);

  const nodeAttrs = new Map<string, NodeAttrRecord>();
  brain.graph.forEachNode((id) => {
    nodeAttrs.set(id, {
      active: !res.hiddenNodeIds.has(id),
      isDimmed: res.dimmedNodeIds.has(id),
      isHighlighted: res.highlightedNodeIds.has(id),
      isActive: activeNodeIds.has(id),
      isHovered: hoveredNodeIds.has(id),
      isPreviewed: res.previewedNodeIds.has(id),
      isPathStop: pathStopNodeIds.has(id),
    });
  });

  const edgeAttrs = new Map<string, EdgeAttrRecord>();
  brain.graph.forEachEdge((key, _attrs, source, target) => {
    const sourceActive = !res.hiddenNodeIds.has(source);
    const targetActive = !res.hiddenNodeIds.has(target);
    const active = !res.hiddenEdgeKeys.has(key) && sourceActive && targetActive;
    edgeAttrs.set(key, {
      active,
      isActive: activeEdgeKeys.has(key),
      isHovered: res.hoveredEdgeKeys.has(key),
      isDimmed: res.dimmedEdgeKeys.has(key),
      isHighlighted: res.highlightedEdgeKeys.has(key),
      isPreviewed: res.previewedEdgeKeys.has(key),
      isPath: res.pathEdgeKeys.has(key),
    });
  });

  // The single `labeledNodeIds` union out of evaluateTraversal IS the desired-
  // label set (provenance is the query set). `byId` label sources are already
  // graph-filtered, matching the reconciler's live `hasNode` gate.
  return { nodeAttrs, edgeAttrs, labelNodeIds: new Set(withHubs(brain, res.labeledNodeIds)) };
};

/** The ACTUAL painter inputs — read from the brain graph + `labelStore` as painted. */
export const captureActualFrame = (brain: GraphologyBrain): Frame => {
  const nodeAttrs = new Map<string, NodeAttrRecord>();
  brain.graph.forEachNode((id, attributes) => {
    const rec = {} as NodeAttrRecord;
    for (const attr of NODE_ATTRS) {
      // `active` defaults true (a fresh node is visible); the rest default false.
      rec[attr] = readBooleanAttr(attributes, attr, attr === "active");
    }
    nodeAttrs.set(id, rec);
  });

  const edgeAttrs = new Map<string, EdgeAttrRecord>();
  brain.graph.forEachEdge((key, attributes) => {
    const rec = {} as EdgeAttrRecord;
    for (const attr of EDGE_ATTRS) {
      rec[attr] = readBooleanAttr(attributes, attr, attr === "active");
    }
    edgeAttrs.set(key, rec);
  });

  return {
    nodeAttrs,
    edgeAttrs,
    labelNodeIds: new Set(useLabelStore.getState().labels.keys()),
  };
};
