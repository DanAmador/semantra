import { evaluatePipelineCached } from "./pipelineResolvers";
import { resolveProducerTargets } from "./resolveProducerTargets";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { queryMapById } from "@/entities/query/lib/queryHelpers";
import { pathStopSources, type Action, type PathSource } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import type { ActionBinding, Query } from "@/entities/query/model/unifiedQuery";
import { getHost } from "@/shared/host/currentHost";

/**
 * A path names only its two ends (ticket semantra/quiet-scene/138): the nodes of its first and last
 * stop that lie on the route. The others are named when hovered; a lone stop names its own nodes.
 */
const pathEndNodes = (brain: GraphologyBrain, source: PathSource, route: ReadonlySet<string>): Set<string> => {
  const stops = pathStopSources(source);
  const ends = stops.length > 1 ? [stops[0]!, stops[stops.length - 1]!] : stops;
  const named = new Set<string>();
  for (const stop of ends) {
    for (const nodeId of evaluatePipelineCached(brain, stop, []).nodes) if (route.has(nodeId)) named.add(nodeId);
  }
  return named;
};

export interface DerivedNodeState {
  isVisible: boolean;
  isDimmed?: boolean;
  isHighlighted?: boolean;
  isLabeled?: boolean;
  isHovered?: boolean;
  isPreviewed?: boolean;
}

export interface DerivedEdgeState {
  isVisible?: boolean;
  isDimmed?: boolean;
  isHighlighted?: boolean;
  isLabeled?: boolean;
  isHovered?: boolean;
  isPreviewed?: boolean;
}

export interface DerivationResult {
  /** Node ids that should be hidden (active=false). */
  hiddenNodeIds: Set<string>;
  dimmedNodeIds: Set<string>;
  highlightedNodeIds: Set<string>;
  /** Nodes carrying the persistent `label` stamp action. */
  labeledNodeIds: Set<string>;
  labeledEdgeKeys: Set<string>;
  hoveredNodeIds: Set<string>;
  hoveredEdgeKeys: Set<string>;
  previewedNodeIds: Set<string>;
  previewedEdgeKeys: Set<string>;
  /** Nodes/edges carrying the `select` action (`system:selection-active`) → `isActive`. */
  selectedNodeIds: Set<string>;
  selectedEdgeKeys: Set<string>;
  /** Nodes fixed by durable user pin queries. */
  pinnedNodeIds: Set<string>;
  hiddenEdgeKeys: Set<string>;
  dimmedEdgeKeys: Set<string>;
  highlightedEdgeKeys: Set<string>;
  /** Edges on the route of an enabled path Query that highlights (#152) → `isPath`. */
  pathEdgeKeys: Set<string>;
  /** The stops of an enabled path Query that highlights (#236): its ends and any via → `isPathStop`. */
  pathStopNodeIds: Set<string>;
  /** Full per-node derived state for nodes touched by any query. */
  nodeState: Map<string, DerivedNodeState>;
  /** Full per-edge derived state for edges touched by any query. */
  edgeState: Map<string, DerivedEdgeState>;
}

/**
 * Cache the id→query map by the identity of the array it was built from —
 * the steady state re-runs derivation against the same array ref, so this
 * skips the O(n) rebuild. Mirrors `pipelineCacheKey`'s array-ref cache.
 */
const queryMapCache = new WeakMap<readonly unknown[], Map<string, Query>>();

export const cachedQueryMap = (
  arr: readonly unknown[],
  build: () => Map<string, Query>
): Map<string, Query> => {
  const hit = queryMapCache.get(arr);
  if (hit) return hit;
  const built = build();
  queryMapCache.set(arr, built);
  return built;
};

/**
 * Pure derivation: resolves each query's selector and folds effects into
 * per-node/per-edge state. `hide`/`dim`/`highlight` resolve by list order
 * (last query wins); `label` and `select` (→ `isActive`) accumulate independently.
 */
export function evaluateTraversal(
  brain: GraphologyBrain,
  queries: NamedQuery[]
): DerivationResult;
export function evaluateTraversal(
  brain: GraphologyBrain,
  bindings: ActionBinding[],
  queries: Query[]
): DerivationResult;
export function evaluateTraversal(
  brain: GraphologyBrain,
  bindingsOrQueries: ActionBinding[] | NamedQuery[],
  queries?: Query[]
): DerivationResult {
  const hiddenNodeIds = new Set<string>();
  const dimmedNodeIds = new Set<string>();
  const highlightedNodeIds = new Set<string>();
  const labeledNodeIds = new Set<string>();
  const labeledEdgeKeys = new Set<string>();
  const hoveredNodeIds = new Set<string>();
  const hoveredEdgeKeys = new Set<string>();
  const previewedNodeIds = new Set<string>();
  const previewedEdgeKeys = new Set<string>();
  const selectedNodeIds = new Set<string>();
  const selectedEdgeKeys = new Set<string>();
  const pinnedNodeIds = new Set<string>();
  const hiddenEdgeKeys = new Set<string>();
  const dimmedEdgeKeys = new Set<string>();
  const highlightedEdgeKeys = new Set<string>();
  const pathEdgeKeys = new Set<string>();
  const pathStopNodeIdSet = new Set<string>();
  const nodeState = new Map<string, DerivedNodeState>();
  const edgeState = new Map<string, DerivedEdgeState>();

  // Last appearance action assigned per node/edge (later queries overwrite earlier).
  const nodeWinner = new Map<string, Action>();
  const edgeWinner = new Map<string, Action>();
  const finalNodes = new Set<string>();
  const finalEdges = new Set<string>();

  let normalizedBindings: ActionBinding[];
  let queryMap: Map<string, Query>;

  if (queries === undefined) {
    // 2-arg form: a NamedQuery[] carrying its own action. Lower each query that
    // declares an action to a normalized binding; the query set is its own
    // id→query map.
    const unified = bindingsOrQueries as NamedQuery[];
    normalizedBindings = unified
      .filter((u) => u.action !== undefined)
      .map((u) => ({
        queryId: u.id,
        action: u.action!,
        target: u.target,
        enabled: u.enabled !== false,
        origin: u.origin ?? "user",
        transient: u.transient,
        params: u.params,
      }));
    queryMap = cachedQueryMap(unified, () => queryMapById(unified));
  } else {
    normalizedBindings = bindingsOrQueries as ActionBinding[];
    queryMap = cachedQueryMap(queries, () => new Map(queries.map((q) => [q.id, q])));
  }

  // Disabled queries (enabled === false) are parked: kept in the store but
  // excluded from derivation so toggling off restores the underlying state.
  // Otherwise queries apply in list order — later entries win on conflict.
  const ordered = normalizedBindings.filter((b) => b.enabled !== false);

  for (const binding of ordered) {
    const query = queryMap.get(binding.queryId);
    if (!query) continue;

    // Producer-kind dispatch lives in one place (`resolveProducerTargets`):
    // pipelines walk the brain; generators read their scored registry record,
    // so a generator can drive any appearance action, not just attract.
    const targets = resolveProducerTargets(brain, query);
    if (!targets) continue;

    if (binding.action === "label") {
      // The persistent label stamp: a query is always a set of nodes; edges come
      // along only when the source yields them. Labeled nodes render text
      // independent of the ephemeral active status (no glow).
      // Obsidian names every note on a path, the ones in between too; elsewhere only its ends.
      const named =
        getHost().preferredLayout !== "thin" && query.producer.kind === "pipeline" && query.producer.source.kind === "path"
          ? pathEndNodes(brain, query.producer.source, targets.nodes)
        : targets.nodes;
      for (const nodeId of named) labeledNodeIds.add(nodeId);
      for (const edgeKey of targets.edges) labeledEdgeKeys.add(edgeKey);
      continue;
    }

    if (binding.action === "hover") {
      for (const nodeId of targets.nodes) hoveredNodeIds.add(nodeId);
      for (const edgeKey of targets.edges) hoveredEdgeKeys.add(edgeKey);
      continue;
    }

    if (binding.action === "preview") {
      for (const nodeId of targets.nodes) previewedNodeIds.add(nodeId);
      for (const edgeKey of targets.edges) previewedEdgeKeys.add(edgeKey);
      continue;
    }

    if (binding.action === "select") {
      // The ephemeral active set as a query result (`system:selection-active`):
      // folds both node and edge targets unconditionally, like hover/preview —
      // the source itself scopes nodes (byId) vs edges (byEdgeId).
      for (const nodeId of targets.nodes) selectedNodeIds.add(nodeId);
      for (const edgeKey of targets.edges) selectedEdgeKeys.add(edgeKey);
      continue;
    }

    if (binding.action === "pin") {
      for (const nodeId of targets.nodes) pinnedNodeIds.add(nodeId);
      continue;
    }

    // A path Query that highlights draws its route in the path look, whatever else paints it.
    if (
      binding.action === "highlight" &&
      query.producer.kind === "pipeline" &&
      query.producer.source.kind === "path"
    ) {
      for (const edgeKey of targets.edges) pathEdgeKeys.add(edgeKey);
      // Its stops wear a ring (#236), when it has a route at all: `pathStopNodeIds`, each stop
      // read through the pipeline cache, since hover runs this pass again.
      if (targets.nodes.size > 0) {
        for (const stop of pathStopSources(query.producer.source)) {
          for (const nodeId of evaluatePipelineCached(brain, stop, []).nodes) pathStopNodeIdSet.add(nodeId);
        }
      }
    }

    // Appearance action: winner wins.
    const target = binding.target ?? "nodes";
    if (target === "nodes" || target === "both") {
      for (const nodeId of targets.nodes) {
        if (finalNodes.has(nodeId)) continue;
        nodeWinner.set(nodeId, binding.action as Action);
        if (binding.final) finalNodes.add(nodeId);
      }
    }
    if (target === "edges" || target === "both") {
      for (const edgeKey of targets.edges) {
        if (finalEdges.has(edgeKey)) continue;
        edgeWinner.set(edgeKey, binding.action as Action);
        if (binding.final) finalEdges.add(edgeKey);
      }
    }
  }

  for (const [nodeId, action] of nodeWinner) {
    if (action === "hide") {
      hiddenNodeIds.add(nodeId);
      nodeState.set(nodeId, { isVisible: false });
    } else if (action === "dim") {
      dimmedNodeIds.add(nodeId);
      nodeState.set(nodeId, { isVisible: true, isDimmed: true });
    } else if (action === "highlight") {
      highlightedNodeIds.add(nodeId);
      nodeState.set(nodeId, { isVisible: true, isHighlighted: true });
    }
  }

  for (const [edgeKey, action] of edgeWinner) {
    if (action === "hide") {
      hiddenEdgeKeys.add(edgeKey);
      edgeState.set(edgeKey, { isVisible: false });
    } else if (action === "dim") {
      dimmedEdgeKeys.add(edgeKey);
      edgeState.set(edgeKey, { isVisible: true, isDimmed: true });
    } else if (action === "highlight") {
      highlightedEdgeKeys.add(edgeKey);
      edgeState.set(edgeKey, { isVisible: true, isHighlighted: true });
    }
  }

  for (const nodeId of labeledNodeIds) {
    const existing = nodeState.get(nodeId) ?? { isVisible: true };
    nodeState.set(nodeId, { ...existing, isLabeled: true });
  }
  for (const edgeKey of labeledEdgeKeys) {
    const existing = edgeState.get(edgeKey) ?? {};
    edgeState.set(edgeKey, { ...existing, isLabeled: true });
  }

  for (const nodeId of hoveredNodeIds) {
    const existing = nodeState.get(nodeId) ?? { isVisible: true };
    nodeState.set(nodeId, { ...existing, isHovered: true });
  }
  for (const edgeKey of hoveredEdgeKeys) {
    const existing = edgeState.get(edgeKey) ?? {};
    edgeState.set(edgeKey, { ...existing, isHovered: true });
  }
  for (const nodeId of previewedNodeIds) {
    const existing = nodeState.get(nodeId) ?? { isVisible: true };
    nodeState.set(nodeId, { ...existing, isPreviewed: true });
  }
  for (const edgeKey of previewedEdgeKeys) {
    const existing = edgeState.get(edgeKey) ?? {};
    edgeState.set(edgeKey, { ...existing, isPreviewed: true });
  }

  return {
    hiddenNodeIds,
    dimmedNodeIds,
    highlightedNodeIds,
    labeledNodeIds,
    labeledEdgeKeys,
    hoveredNodeIds,
    hoveredEdgeKeys,
    previewedNodeIds,
    previewedEdgeKeys,
    selectedNodeIds,
    selectedEdgeKeys,
    pinnedNodeIds,
    hiddenEdgeKeys,
    dimmedEdgeKeys,
    highlightedEdgeKeys,
    pathEdgeKeys,
    pathStopNodeIds: pathStopNodeIdSet,
    nodeState,
    edgeState,
  };
}
