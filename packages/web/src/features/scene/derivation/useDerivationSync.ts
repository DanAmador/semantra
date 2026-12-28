import { useEffect, useRef, useCallback } from "react";


import {
  auditFrame,
  reportAuditViolations,
} from "./determinism/frameAudit";
import { evaluateTraversal } from "./evaluateTraversal";
import type { FoldExclusions } from "./fold/foldPlan";
import {
  clearFoldTracking,
  foldKeepsNode,
  NO_FOLD_TRACKING,
  syncFold,
  withHubs,
  type FoldTracking,
} from "./fold/foldSync";
import { onGroupingAlgorithmReady } from "./groupings/groupingAlgorithmResults";
import { clearPipelineCache } from "./pipelineResolvers";
import { getTransientQueries } from "./systemQueries";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore, useGraphEvents, useHoverStore } from "@/entities/brain/store";
import { useOntologyPreviewStore } from "@/entities/ontology/store/ontologyPreviewStore";
import { selectPruneOrphans } from "@/entities/ontology/store/ontologyQueryStore";
import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import { selectActionBindings } from "@/entities/query/model/actionBindingSelectors";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { effectiveLabelsEnabled } from "@/entities/query/model/queryLabelVisibility";
import type { ActionBinding, Query } from "@/entities/query/model/unifiedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";
import { useDirectedWalkStore } from "@/features/interaction/state/directedWalkStore";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { useRecentResultGlowStore } from "@/features/scene/derivation/recentResultGlowStore";
import { useStoreSubscriptions } from "@/shared/hooks/useStoreSubscriptions";
import { isEntityActive } from "@/shared/lib/graphAttrHelpers";
import { setTimeout } from "@/shared/lib/timers";
import { useCoalescedCallback } from "@/shared/lib/useCoalescedCallback";
import { useHostActiveNoteStore } from "@/shared/store/hostActiveNoteStore";
import { useHostShownStore } from "@/shared/store/hostShownStore";
import { useLabelStore } from "@/shared/store/labelStore";
import { useViewportControlsStore } from "@/shared/store/viewportControlsStore";


type Brain = GraphologyBrain;

interface DerivedRefs {
  hidden: { current: Set<string> };
  dimmed: { current: Set<string> };
  highlighted: { current: Set<string> };
  /** Active set painted `isActive` — from `system:selection-active`'s `select` action. */
  activeNodes: { current: Set<string> };
  activeEdges: { current: Set<string> };
  pinnedNodes: { current: Set<string> };
  /** Persistent `label`-stamp set — from `evaluateTraversal`. */
  labeledNodes: { current: Set<string> };
  hoveredNodes: { current: Set<string> };
  hoveredEdges: { current: Set<string> };
  previewedNodes: { current: Set<string> };
  previewedEdges: { current: Set<string> };
  dimmedEdges: { current: Set<string> };
  highlightedEdges: { current: Set<string> };
  /** Edges on a path Query's route → `isPath` (#152). */
  pathEdges: { current: Set<string> };
  /** A shown path's stops → `isPathStop` (#236). */
  pathStops: { current: Set<string> };
  /** The fold plan last written as marks, and the brain it was written to (`fold/foldSync.ts`). */
  fold: { current: FoldTracking };
}

/**
 * Single brain authority for derived appearance: `hide`→`active`,
 * `dim`→`isDimmed`, `highlight`→`isHighlighted`, plus the `label` set and
 * `isActive` (same tick as the selection write).
 */
export function useDerivationSync() {
  const refs = useRef<DerivedRefs>({
    hidden: { current: new Set() },
    dimmed: { current: new Set() },
    highlighted: { current: new Set() },
    activeNodes: { current: new Set() },
    activeEdges: { current: new Set() },
    pinnedNodes: { current: new Set() },
    labeledNodes: { current: new Set() },
    hoveredNodes: { current: new Set() },
    hoveredEdges: { current: new Set() },
    previewedNodes: { current: new Set() },
    previewedEdges: { current: new Set() },
    dimmedEdges: { current: new Set() },
    highlightedEdges: { current: new Set() },
    pathEdges: { current: new Set() },
    pathStops: { current: new Set() },
    fold: { current: NO_FOLD_TRACKING },
  }).current;

  const apply = useCallback(() => recompute(refs), [refs]);

  useEffect(() => {
    apply();
  }, [apply]);

  useStoreSubscriptions([
    () => useSemanticQueryResultStore.subscribe(apply),
    () => useRecentResultGlowStore.subscribe(apply),
    () => useHostActiveNoteStore.subscribe(apply),
    () => useHostShownStore.subscribe(apply),
    () => queryResultRegistry.subscribe(apply),
    () => useNamedQueryStore.subscribe(apply),
    () => useHoverStore.subscribe(apply),
    () => useSelectionStore.subscribe(apply),
    () => useOntologyPreviewStore.subscribe(apply),
    () => useDirectedWalkStore.subscribe(apply),
    () => useViewportControlsStore.subscribe(apply),
    () =>
      useLabelStore.subscribe((state, prevState) => {
        if (
          state.showLabels !== prevState.showLabels ||
          state.showEdgeLabelsOnHover !== prevState.showEdgeLabelsOnHover
        ) {
          apply();
        }
      }),
    () => useInteractivePathStore.subscribe(apply),
    // A Louvain result landing from the grouping Worker: a fold set before it (a Workspace
    // opened folded, Collapse right after choosing Communities) folds then, not at the next hover.
    () => onGroupingAlgorithmReady(apply),
  ]);

  // Re-derive when topology changes, so new nodes/edges get rule-driven
  // effects and dropped ones leave the tracked sets. Topology events can arrive
  // one-per-row during streaming ingest, so coalesce into one recompute/frame.
  const coalescedRecompute = useCoalescedCallback(() => recompute(refs));
  useGraphEvents({
    nodeAdded: coalescedRecompute,
    nodeDropped: coalescedRecompute,
    edgeAdded: coalescedRecompute,
    edgeDropped: coalescedRecompute,
    structuralChange: (payload) => {
      if (payload.type === "collapsedChanged" || payload.type === "activeChanged") {
        coalescedRecompute();
      }
    },
    cleared: () => {
      clearPipelineCache();
      refs.hidden.current = new Set();
      refs.dimmed.current = new Set();
      refs.highlighted.current = new Set();
      refs.activeNodes.current = new Set();
      refs.activeEdges.current = new Set();
      refs.pinnedNodes.current = new Set();
      useLabelStore.getState().setDerivationLabelNodeIds(new Set());
      refs.labeledNodes.current = new Set();
      refs.hoveredNodes.current = new Set();
      refs.hoveredEdges.current = new Set();
      refs.previewedNodes.current = new Set();
      refs.previewedEdges.current = new Set();
      refs.dimmedEdges.current = new Set();
      refs.highlightedEdges.current = new Set();
      refs.pathEdges.current = new Set();
      refs.pathStops.current = new Set();
      refs.fold.current = clearFoldTracking(useGraphStore.getState().brain);
    },
  });
}


const recompute = (refs: DerivedRefs) => {
  const brain = useGraphStore.getState().brain;
  const queries = useNamedQueryStore.getState().queries;
  const bindings = selectActionBindings(queries);

  // The live line's fold first: its plan, its marks on the nodes, and the plan the registry's
  // `system:fold-hide` entry reads below (ticket semantra/supernodes/044).
  // What other Queries hide (their hide bindings alone, never the fold's own), so a hub they hide
  // hands over to the next best-linked member and the counts follow what they leave shown, in the
  // same tick whatever the order the Queries were made in.
  const hiddenByOthers = (): FoldExclusions => {
    const hides = bindings.filter((binding) => binding.action === "hide");
    if (hides.length === 0) return {};
    const { hiddenNodeIds, hiddenEdgeKeys } = evaluateTraversal(brain, hides, queries);
    return { nodes: hiddenNodeIds, links: hiddenEdgeKeys };
  };
  refs.fold.current = syncFold(brain, queries, refs.fold.current, hiddenByOthers);

  const extraBindings: ActionBinding[] = [];
  const extraQueries: Query[] = [];

  // Transient system queries append after the persisted queries — this
  // registry order (hover, preview, …) is the documented cascade order. Each
  // entry contributes only while its store is non-empty.
  for (const { query, binding } of getTransientQueries(brain)) {
    extraQueries.push(query);
    extraBindings.push(binding);
  }

  // Gate `label`-action bindings by per-query visibility here, before
  // evaluateTraversal's union loses per-query attribution. The array ref is
  // reused verbatim when idle so its queryMap cache still hits.
  const allQueries: NamedQuery[] =
    extraQueries.length === 0 ? queries : [...queries, ...extraQueries];
  const gatedBindings = [...bindings, ...extraBindings].filter((binding) => {
    if (binding.action !== "label") return true;
    // System label bindings bypass the per-query toggle, which only governs
    // user-authored persisted `label` queries; their own gating (showLabels /
    // legibility) is applied in the registry builders.
    if (binding.origin === "system") return true;
    return effectiveLabelsEnabled(binding.queryId, allQueries);
  });

  const {
    hiddenNodeIds,
    dimmedNodeIds,
    highlightedNodeIds,
    hoveredNodeIds: tracedHoveredNodeIds,
    hoveredEdgeKeys: resolvedHoveredEdgeKeys,
    previewedNodeIds: resolvedPreviewedNodeIds,
    previewedEdgeKeys: resolvedPreviewedEdgeKeys,
    selectedNodeIds: tracedSelectedNodeIds,
    selectedEdgeKeys: resolvedSelectedEdgeKeys,
    pinnedNodeIds,
    hiddenEdgeKeys,
    dimmedEdgeKeys,
    highlightedEdgeKeys,
    labeledNodeIds: tracedLabeledNodeIds,
    pathEdgeKeys,
    pathStopNodeIds: tracedPathStopNodeIds,
  } = evaluateTraversal(brain, gatedBindings, allQueries);

  // A hidden member that is hovered, selected, a path stop or labelled lights the hub that stands
  // for it (dimming is not mapped). The determinism oracle and audit map the same sets.
  const resolvedHoveredNodeIds = withHubs(brain, tracedHoveredNodeIds);
  const resolvedSelectedNodeIds = withHubs(brain, tracedSelectedNodeIds);
  const pathStopNodeIds = withHubs(brain, tracedPathStopNodeIds);
  const labeledNodeIds = withHubs(brain, tracedLabeledNodeIds);

  // Prune orphaned nodes (opt-in, Links panel): a node left with no active
  // incident edge is hidden too, trickling a hidden edge type down to the
  // nodes it isolated. One pass is already a fixpoint for "zero active edges".
  // TODO(trickle): iteratively prune the leaves this exposes, to a fixpoint.
  const nodesToHide = selectPruneOrphans(queries)
    ? unionOrphans(brain, hiddenNodeIds, hiddenEdgeKeys)
    : hiddenNodeIds;

  applyBooleanNodeAttribute(brain, nodesToHide, refs.hidden.current, "active", {
    activeValue: false,
    inactiveValue: true,
  });
  applyBooleanNodeAttribute(brain, dimmedNodeIds, refs.dimmed.current, "isDimmed");
  applyBooleanNodeAttribute(
    brain,
    highlightedNodeIds,
    refs.highlighted.current,
    "isHighlighted"
  );
  // Active set → isActive, derived from `system:selection-active`'s `select`
  // action — the query set is the witness, selectionStore only the input.
  const activeNodeIds = resolvedSelectedNodeIds;
  const activeEdgeKeys = resolvedSelectedEdgeKeys;
  applyBooleanNodeAttribute(
    brain,
    activeNodeIds,
    refs.activeNodes.current,
    "isActive"
  );
  // Pin state is query-derived just like every other scene state. The
  // simulation constraint bridge consumes this attribute; UI never writes it.
  applyBooleanNodeAttribute(brain, pinnedNodeIds, refs.pinnedNodes.current, "isPinned");
  // Persistent label stamp → published source set; the label reconciler owns entries.
  useLabelStore.getState().setDerivationLabelNodeIds(labeledNodeIds);
  applyBooleanNodeAttribute(
    brain,
    resolvedHoveredNodeIds,
    refs.hoveredNodes.current,
    "isHovered"
  );
  applyBooleanNodeAttribute(
    brain,
    resolvedPreviewedNodeIds,
    refs.previewedNodes.current,
    "isPreviewed"
  );
  // A shown path's stops wear a ring (#236): paint only, like `isPath` on its links.
  applyBooleanNodeAttribute(brain, pathStopNodeIds, refs.pathStops.current, "isPathStop");

  // Synchronize edge active states from explicit query results only: the
  // collapse DSL hides the exact leaf edges it matched, preserving any
  // degree > 1 backbone links.
  brain.graph.forEachEdge((edgeKey, attributes, source, target) => {
    const isHidden = hiddenEdgeKeys.has(edgeKey);
    const sourceActive = isEntityActive(brain.graph.getNodeAttributes(source));
    const targetActive = isEntityActive(brain.graph.getNodeAttributes(target));
    const desiredActive = !isHidden && sourceActive && targetActive;
    const currentActive = isEntityActive(attributes);
    if (currentActive !== desiredActive) {
      brain.updateEdgeAttributes(edgeKey, { active: desiredActive });
    }
  });

  applyBooleanEdgeAttribute(
    brain,
    activeEdgeKeys,
    refs.activeEdges.current,
    "isActive"
  );
  applyBooleanEdgeAttribute(
    brain,
    resolvedHoveredEdgeKeys,
    refs.hoveredEdges.current,
    "isHovered"
  );
  applyBooleanEdgeAttribute(
    brain,
    dimmedEdgeKeys,
    refs.dimmedEdges.current,
    "isDimmed"
  );
  applyBooleanEdgeAttribute(
    brain,
    highlightedEdgeKeys,
    refs.highlightedEdges.current,
    "isHighlighted"
  );
  applyBooleanEdgeAttribute(
    brain,
    resolvedPreviewedEdgeKeys,
    refs.previewedEdges.current,
    "isPreviewed"
  );
  applyBooleanEdgeAttribute(brain, pathEdgeKeys, refs.pathEdges.current, "isPath");

  refs.hidden.current = existingNodes(brain, nodesToHide);
  refs.dimmed.current = existingNodes(brain, dimmedNodeIds);
  refs.highlighted.current = existingNodes(brain, highlightedNodeIds);
  refs.activeNodes.current = existingNodes(brain, activeNodeIds);
  refs.activeEdges.current = existingEdges(brain, activeEdgeKeys);
  refs.pinnedNodes.current = existingNodes(brain, pinnedNodeIds);
  // Track stamped ids verbatim (not graph-filtered) so the next recompute can
  // publish removals even after a node leaves the graph.
  refs.labeledNodes.current = labeledNodeIds;
  refs.hoveredNodes.current = existingNodes(brain, resolvedHoveredNodeIds);
  refs.hoveredEdges.current = existingEdges(brain, resolvedHoveredEdgeKeys);
  refs.previewedNodes.current = existingNodes(brain, resolvedPreviewedNodeIds);
  refs.previewedEdges.current = existingEdges(brain, resolvedPreviewedEdgeKeys);
  refs.dimmedEdges.current = existingEdges(brain, dimmedEdgeKeys);
  refs.highlightedEdges.current = existingEdges(brain, highlightedEdgeKeys);
  refs.pathEdges.current = existingEdges(brain, pathEdgeKeys);
  refs.pathStops.current = existingNodes(brain, pathStopNodeIds);

  scheduleDevFrameAudit(brain, {
    queries: allQueries,
    bindings: gatedBindings,
  });
};

const scheduleDevFrameAudit = (
  brain: Brain,
  querySet: { queries: Query[]; bindings: ActionBinding[] }
) => {
  if (!import.meta.env.DEV) return;
  const token = ++devAuditToken;
  // Label reconciliation is driven by a subscription to the derivation label set
  // above. Audit the latest settled recompute only, after that subscription has
  // had a macrotask to apply labels; intermediate same-tick writes are not frames.
  setTimeout(() => {
    if (token !== devAuditToken) return;
    const violations = auditFrame(brain, querySet);
    reportAuditViolations(violations);
  }, 0);
};

let devAuditToken = 0;

const applyBooleanNodeAttribute = (
  brain: Brain,
  nextIds: Set<string>,
  prevIds: Set<string>,
  attribute: "active" | "isDimmed" | "isHighlighted" | "isActive" | "isHovered" | "isPreviewed" | "isPinned" | "isPathStop",
  values: { activeValue?: boolean; inactiveValue?: boolean } = {}
) => {
  const activeValue = values.activeValue ?? true;
  const inactiveValue = values.inactiveValue ?? false;
  // One graphology pass over all nodes → a single batch event.
  // `updateEachNode` only visits existing nodes, so `hasNode` guards fold away.
  // member → activeValue, was-member-now-not → inactiveValue, else untouched.
  brain.updateEachNode(
    (id, attrs) => {
      if (nextIds.has(id)) {
        if (attrs[attribute] === activeValue) return attrs;
        return { ...attrs, [attribute]: activeValue };
      }
      if (prevIds.has(id)) {
        if (attrs[attribute] === activeValue) {
          return { ...attrs, [attribute]: inactiveValue };
        }
      }
      return attrs;
    },
    { attributes: [attribute] }
  );
};

const applyBooleanEdgeAttribute = (
  brain: Brain,
  nextKeys: Set<string>,
  prevKeys: Set<string>,
  attribute: "isActive" | "isHovered" | "isDimmed" | "isHighlighted" | "isPreviewed" | "isPath"
) => {
  // One graphology pass over all edges → a single batch event.
  // `updateEachEdge` only visits existing edges, so `hasEdge` guards fold away.
  // member → true, was-member-now-not → false, else untouched.
  brain.updateEachEdge(
    (key, attrs) => {
      if (nextKeys.has(key)) {
        if (attrs[attribute] === true) return attrs;
        return { ...attrs, [attribute]: true };
      }
      if (prevKeys.has(key)) {
        if (attrs[attribute] === true) {
          return { ...attrs, [attribute]: false };
        }
      }
      return attrs;
    },
    { attributes: [attribute] }
  );
};

const existingNodes = (brain: Brain, ids: Set<string>) => {
  const next = new Set<string>();
  for (const id of ids) {
    if (brain.graph.hasNode(id)) next.add(id);
  }
  return next;
};

/**
 * `hiddenNodeIds` plus every node left with no active incident edge (single
 * pass): orphaned when it has edges but each is hidden or has a hidden
 * endpoint. Nodes that never had an edge are left visible.
 */
const unionOrphans = (
  brain: Brain,
  hiddenNodeIds: Set<string>,
  hiddenEdgeKeys: Set<string>
): Set<string> => {
  const out = new Set(hiddenNodeIds);
  brain.graph.forEachNode((nodeId) => {
    if (hiddenNodeIds.has(nodeId)) return;
    const incident = brain.graph.edges(nodeId);
    if (incident.length === 0) return;
    // A hub holds its folded Group, and a node a fold link ends at is linked through it.
    if (foldKeepsNode(brain, nodeId)) return;
    const hasActiveEdge = incident.some((edgeKey) => {
      if (hiddenEdgeKeys.has(edgeKey)) return false;
      const [source, target] = brain.graph.extremities(edgeKey);
      return !hiddenNodeIds.has(source) && !hiddenNodeIds.has(target);
    });
    if (!hasActiveEdge) out.add(nodeId);
  });
  return out;
};

const existingEdges = (brain: Brain, keys: Set<string>) => {
  const next = new Set<string>();
  for (const key of keys) {
    if (brain.graph.hasEdge(key)) next.add(key);
  }
  return next;
};
