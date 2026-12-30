import { useCallback, useMemo, useSyncExternalStore } from "react";

import { describeSource, describeTraversalEffect } from "../describe";

import { isAutogenHandle } from "./queryDependencyGraph";

import { useGraphStore } from "@/entities/brain/store";
import type { GroupingQuery } from "@/entities/query/command/groupingCommands";
import type { RemoteCommand } from "@/entities/query/command/queryCommand";
import { printGrouping } from "@/entities/query/command/text/groupingGrammar";
import { compoundResultNodeIds } from "@/entities/query/lib/compoundResultNodeIds";
import { queryMapById } from "@/entities/query/lib/queryHelpers";
import { queryResultNodeIds } from "@/entities/query/lib/queryResultRegistry";
import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import {
  pathProposal,
  remoteHostForSource,
  remoteHostSources,
  resolveRemoteHost,
} from "@/entities/query/lib/remoteHost";
import { resolveConnectorPathTarget } from "@/entities/query/lib/resolveConnectorPathTarget";
import { useQueryProjection } from "@/entities/query/lib/useQueryProjection";
import { selectActionBindings } from "@/entities/query/model/actionBindingSelectors";
import { collectQueryRefs } from "@/entities/query/model/collectQueryRefs";
import type { Source } from "@/entities/query/model/derivedQuery";
import { isFrozenCopy } from "@/entities/query/model/liveGrouping";
import {
  resultIdForNamedQuery,
  statusHasError,
  statusIsDone,
  type NamedQuery,
  type NamedQueryStatus,
} from "@/entities/query/model/namedQuery";
import { isNoteGroupsQuery } from "@/entities/query/model/noteGroups";
import { isSystemQuery } from "@/entities/query/model/queryOrigin";
import type { RemoteQueryPlan } from "@/entities/query/model/remoteQuery";
import type { ActionBinding } from "@/entities/query/model/unifiedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useQueryRunStore } from "@/entities/query/store/queryRunStore";
import { readSelectionSets } from "@/features/interaction/state/layerSelector";
import { printRouteChain, routeChain } from "@/features/scene/derivation/pathRoute";
import { resolveProducerTargets } from "@/features/scene/derivation/resolveProducerTargets";
import { SINK_QUERY_ID_PREFIX } from "@/features/scene/derivation/useQuerySinkForces";

/** The chip's display status, derived from run store + status, not stored.
 *  `not-run` is the honest resting state for a binding that hasn't resolved anything yet. */
export type QueryDisplayStatus =
  | "idle"
  | "running"
  | "done"
  | "error"
  | "not-run";

/** An appearance binding has only really "run" once it resolves at least one node or edge; otherwise it's dormant (`not-run`), not a genuine `done` match against nothing. */
export const appearanceRowStatus = (
  nodeCount: number,
  edgeCount = 0,
): QueryDisplayStatus => (nodeCount > 0 || edgeCount > 0 ? "done" : "not-run");

export interface QueryFetchOffer {
  label: string;
  command: RemoteCommand;
  sourceId: string;
}

export interface BaseQueryListItem {
  id: string;
  label: string;
  summary: string;
  status: QueryDisplayStatus;
  count: number;
  nodeIds: string[];
  enabled: boolean;
  canToggleEnabled: boolean;
  system: boolean;
  parentIds: string[];
  handle?: string;
  edgeCount?: number;
  sinkId?: string;
  queryText?: string;
  threshold01?: number;
  canPromoteToSink?: boolean;
  fetchOffer?: QueryFetchOffer;
  /**
   * The query itself when it is a frozen copy of the Group by (`isFrozenCopy`): it draws nothing and
   * has no switch, and the Scene Queries Panel lists it as its own row with the bar's actions
   * (`FrozenGroupingLine`, ticket 072).
   */
  frozenCopy?: GroupingQuery;
}

export interface AppearanceQueryItem extends BaseQueryListItem {
  type: "appearance";
  badge: string;
}

export interface StructuralQueryItem extends BaseQueryListItem {
  type: "structural";
  badge: string;
}

export interface NamedQueryItem extends BaseQueryListItem {
  type: "named";
  badge: string;
}

/** One row in the unified query registry — a flat projection of every query
 *  store into a common shape the list can render and filter. */
export type QueryListItem = AppearanceQueryItem | StructuralQueryItem | NamedQueryItem;

/**
 * The row's badge/label/summary, read straight off the typed plan. The badge IS
 * `operation.kind` — no source-string sniffing, no connector prefix
 * stripping, and no `params` bag to guess at.
 */
const describeRemote = (
  plan: RemoteQueryPlan
): { badge: string; label: string; summary: string } => {
  const operation = plan.operation;
  switch (operation.kind) {
    case "load":
      if (operation.within) {
        const { roots, hops } = operation.within;
        return {
          badge: "load",
          label: `Loaded part of ${plan.sourceName || "scene"}`,
          summary: `within ${roots.join(", ")}${hops && hops !== 1 ? ` · ${hops} hops` : ""}`,
        };
      }
      return {
        badge: "load",
        label: `Loaded ${plan.sourceName || "scene"}`,
        summary: "full graph import",
      };
    case "lookup":
      return {
        badge: "lookup",
        label: operation.entity.label,
        summary: operation.depth === 0
          ? "single entity"
          : `${operation.depth} ${operation.depth === 1 ? "hop" : "hops"} · ${operation.direction}`,
      };
    case "path":
      return {
        badge: "path",
        label: `${operation.sources.map((e) => e.label).join(" and ")} → ${operation.targets.map((e) => e.label).join(" and ")}`,
        summary: operation.semantic?.intent
          ? `intent "${operation.semantic.intent}"`
          : "shortest path",
      };
    case "match":
      return {
        badge: "match",
        label: `${operation.type.label} matching ${operation.predicates.length} ${operation.predicates.length === 1 ? "filter" : "filters"}`,
        summary: `limit ${operation.limit}`,
      };
    case "expand":
      return {
        badge: "expand",
        label: `${operation.property.label} · ${operation.anchor.label}`,
        summary: `direction ${operation.direction} · limit ${operation.limit}`,
      };
    case "semantic":
      return {
        badge: "semantic",
        label: operation.text ? `Semantic: ${operation.text}` : "Semantic query",
        summary: `threshold ${operation.threshold01} · limit ${operation.limit}`,
      };
  }
};

const describeNamedProducer = (
  nq: NamedQuery
): { badge: string; summary: string } => {
  if (nq.producer.kind === "compound") {
    return {
      badge: "compound",
      summary: `${nq.producer.op} · ${nq.producer.children.length} queries`,
    };
  }
  if (nq.producer.kind === "pipeline") {
    return { badge: "pipeline", summary: describeSource(nq.producer.source) };
  }
  if (nq.producer.kind === "sink") {
    return { badge: "sink", summary: nq.producer.text };
  }
  if (nq.producer.kind === "grouping") {
    return { badge: "group by", summary: printGrouping(nq.producer) };
  }
  if (nq.producer.kind === "noteGroups") {
    return { badge: "group by", summary: `meaning · ${nq.producer.count} groups` };
  }
  const meta = describeRemote(nq.producer.plan);
  return { badge: meta.badge, summary: meta.summary };
};

/** Explicit-edge count for a pipeline source (display-only; safe fallback 0). */
const pipelineEdgeCount = (source: Source): number => {
  try {
    return readSelectionSets(source).edges.size;
  } catch {
    return 0;
  }
};

/** The chip status, derived identically everywhere: running > error > done > idle. */
const deriveDisplayStatus = (
  st: NamedQueryStatus,
  running: boolean
): QueryDisplayStatus =>
  running
    ? "running"
    : statusHasError(st)
      ? "error"
      : statusIsDone(st)
        ? "done"
        : "idle";

type ParentsFor = (
  selfId: string,
  source: Source | undefined,
  explicitParentId: string | undefined
) => string[];

const resolvePathQueryState = (
  brain: Parameters<typeof resolveProducerTargets>[0],
  q: NamedQuery
): { edgeCount: number; summaryOverride?: string; fetchOffer?: QueryFetchOffer } | null => {
  if (q.producer.kind !== "pipeline" || q.producer.source.kind !== "path") {
    return null;
  }
  const targets = resolveProducerTargets(brain, q);
  const edgeCount = targets?.edges.size ?? 0;
  if (edgeCount > 0) {
    // The route strip (#262): a found route reads as a chain, first stop to last.
    const chain = routeChain(brain, q.producer.source);
    return chain ? { edgeCount, summaryOverride: printRouteChain(chain) } : { edgeCount };
  }

  let fetchOffer: QueryFetchOffer | undefined;
  const stops = q.producer.source.stops;
  if (stops && stops.length >= 2) {
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (first?.kind === "byId" && last?.kind === "byId" && first.ids[0] && last.ids[0]) {
      const startId = first.ids[0];
      const endId = last.ids[0];
      const target = resolveConnectorPathTarget(startId, endId);
      if (target) {
        const host =
          resolveRemoteHost(remoteHostSources(), "path", { connectorId: target.connectorId }) ??
          remoteHostForSource(
            { sourceId: target.sourceId, sourceName: "", connectorId: target.connectorId },
            "path"
          );
        if (host) {
          const startLabel = brain.graph.hasNode(startId)
            ? (brain.graph.getNodeAttribute(startId, "label") as string) ?? startId
            : startId;
          const endLabel = brain.graph.hasNode(endId)
            ? (brain.graph.getNodeAttribute(endId, "label") as string) ?? endId
            : endId;
          const proposal = pathProposal(host, {
            sources: [{ id: startId, label: startLabel }],
            targets: [{ id: endId, label: endLabel }],
          });
          fetchOffer = {
            // One path verb (#262): the offer names the bound source it asks, as the composer does.
            label: `Find the path in ${host.sourceName || host.connector.label}`,
            command: { family: "remote", proposal },
            sourceId: target.sourceId,
          };
        }
      }
    }
  }

  return {
    edgeCount,
    summaryOverride: "No route on the graph",
    fetchOffer,
  };
};

/** Appearance lane: one row per action binding, node-set resolved via the shared seam. */
const buildAppearanceRow = (
  b: ActionBinding,
  q: NamedQuery,
  brain: Parameters<typeof resolveProducerTargets>[0],
  parentsFor: ParentsFor,
  parent: NamedQuery | undefined
): QueryListItem => {
  // Goes through the same seam derivation uses, so a row's count matches
  // exactly what evaluateTraversal resolves.
  let nodeIds: string[] = [];
  try {
    nodeIds = [...(resolveProducerTargets(brain, q)?.nodes ?? [])];
  } catch {
    nodeIds = [];
  }
  const pathState = resolvePathQueryState(brain, q);
  // `edgeCount` is a pipeline-only display concern (explicit-edge sources or path route).
  const edgeCount = pathState
    ? pathState.edgeCount
    : q.producer.kind === "pipeline"
      ? pipelineEdgeCount(q.producer.source)
      : 0;

  return {
    id: q.id,
    type: "appearance",
    badge: b.action,
    label: q.label ?? describeTraversalEffect({
      action: b.action,
      source: q.producer.kind === "pipeline" ? q.producer.source : { kind: "all" },
      effectors: q.producer.kind === "pipeline" ? q.producer.effectors : [],
    }),
    summary:
      pathState?.summaryOverride ??
      (q.producer.kind === "pipeline"
        ? describeSource(q.producer.source)
        : describeNamedProducer(q).summary),
    status: appearanceRowStatus(nodeIds.length, edgeCount),
    count: nodeIds.length,
    edgeCount,
    nodeIds,
    enabled: b.enabled !== false,
    // A sink of a "Group by meaning" that is off comes back with it: alone, it would pull notes out of
    // the grouping that took its place.
    canToggleEnabled: !(parent && isNoteGroupsQuery(parent) && parent.enabled === false),
    system: b.origin === "system" || isSystemQuery(q),
    parentIds: parentsFor(
      q.id,
      q.producer.kind === "pipeline" ? q.producer.source : undefined,
      q.parentId
    ),
    fetchOffer: pathState?.fetchOffer,
  };
};

/** Structural lane: a remote producer that materializes topology from a source. */
const buildStructuralRow = (
  nq: NamedQuery,
  plan: RemoteQueryPlan,
  nodeIds: string[],
  displayStatus: QueryDisplayStatus,
  st: NamedQueryStatus
): QueryListItem => {
  const meta = describeRemote(plan);
  return {
    id: nq.id,
    type: "structural",
    badge: meta.badge,
    label: nq.label ?? meta.label,
    summary:
      displayStatus === "idle" && !st.materializations?.length
        ? "ready · toggle on to import"
        : meta.summary,
    status: displayStatus,
    count: nodeIds.length,
    nodeIds,
    // `status` is deliberately session-only. On workspace hydration it is empty
    // even though this durable descriptor may already be enabled or disabled, so
    // the row must read that decision from the query and remain operable while idle.
    enabled: nq.enabled !== false,
    canToggleEnabled: !isSystemQuery(nq),
    system: isSystemQuery(nq),
    parentIds: [],
  };
};

/** Named lane: pipeline / compound / sink rows (topology-materializers are structural). */
const buildNamedRow = (
  nq: NamedQuery,
  nodeIds: string[],
  displayStatus: QueryDisplayStatus,
  st: NamedQueryStatus,
  parentsFor: ParentsFor,
  brain: Parameters<typeof resolveProducerTargets>[0]
): QueryListItem => {
  const sinkId = nq.id.startsWith(SINK_QUERY_ID_PREFIX)
    ? nq.id.slice(SINK_QUERY_ID_PREFIX.length)
    : undefined;
  const sink = nq.producer.kind === "sink" ? nq.producer : undefined;
  // A sink owns a real on/off decision; a pipeline/compound row doesn't, and neither does a frozen
  // copy of the Group by, which draws nothing (the live Group by is the Scene's own, never switched here).
  const frozenCopy = isFrozenCopy(nq) ? nq : undefined;
  const switchable =
    sink != null || nq.producer.kind === "noteGroups" || (nq.producer.kind === "grouping" && !frozenCopy);
  const pathState = resolvePathQueryState(brain, nq);
  const edgeCount = pathState
    ? pathState.edgeCount
    : nq.producer.kind === "pipeline"
      ? pipelineEdgeCount(nq.producer.source)
      : 0;
  // A sink owns a real on/off decision (`setStructuralEnabled` routes it to the
  // semantic result store); a pipeline/compound row has nothing to despawn.
  const namedMeta = describeNamedProducer(nq);

  return {
    id: nq.id,
    type: "named",
    badge: sinkId ? "sink" : namedMeta.badge,
    label: nq.label ?? (isAutogenHandle(nq.handle) ? "Derived query" : `@${nq.handle}`),
    // The handle renders as its own chip — keep the summary for the *query text*
    // only, so we don't print `@handle` twice on the same row.
    summary: pathState?.summaryOverride ?? (sink?.text ?? namedMeta.summary),
    status: displayStatus,
    count: nq.producer.kind === "compound" ? nodeIds.length : st.count ?? nodeIds.length,
    edgeCount,
    nodeIds,
    // As elsewhere, `enabled` belongs to the persisted descriptor, never the
    // ephemeral materialization status restored queries do not have.
    enabled: switchable ? nq.enabled !== false : true,
    canToggleEnabled: switchable && !isSystemQuery(nq),
    system: isSystemQuery(nq),
    handle: nq.handle,
    sinkId,
    queryText: sink?.text,
    threshold01: sink?.threshold01,
    parentIds: parentsFor(
      nq.id,
      nq.producer.kind === "pipeline" ? nq.producer.source : undefined,
      nq.parentId
    ),
    fetchOffer: pathState?.fetchOffer,
    ...(frozenCopy ? { frozenCopy } : {}),
  };
};

const subscribeResults = (notify: () => void) => queryResultRegistry.subscribe(notify);

/**
 * The notes each similarity search matches now. Scores arrive after its query is written, so no
 * store this hook reads moves. Only sinks: projections write results from these rows.
 */
const useSinkMatches = (queries: readonly NamedQuery[]): string =>
  useSyncExternalStore(
    subscribeResults,
    useCallback(
      () =>
        queries
          .filter((query) => query.producer.kind === "sink")
          .map((query) => [...queryResultNodeIds(resultIdForNamedQuery(query))].join())
          .join("|"),
      [queries]
    )
  );

/** Projects every query live in the scene into one filterable list, the Query Explorer's centerpiece. */
export const useQueryRegistry = (): QueryListItem[] => {
  const namedQueries = useNamedQueryStore((s) => s.queries);
  const bindings = useQueryProjection(selectActionBindings);
  const status = useNamedQueryStore((s) => s.status);
  const runningHandles = useQueryRunStore((s) => s.runningHandles);
  const brain = useGraphStore((s) => s.brain);

  const queryMap = useMemo(() => queryMapById(namedQueries), [namedQueries]);
  const sinkMatches = useSinkMatches(namedQueries);

  return useMemo(() => {
    const items: QueryListItem[] = [];

    // Map every query's *result id* (what `byQueryResult` references) back to its
    // logical id (the registry row id), so refs resolve to a parent row.
    const resultIdToLogicalId = new Map<string, string>();
    for (const nq of namedQueries) {
      resultIdToLogicalId.set(resultIdForNamedQuery(nq), nq.id);
    }

    /** Resolve a query's parents: explicit `parentId` first, then inferred refs. */
    const parentsFor = (
      selfId: string,
      source: Source | undefined,
      explicitParentId: string | undefined
    ): string[] => {
      const out: string[] = [];
      const push = (id: string | undefined) => {
        if (id && id !== selfId && !out.includes(id)) out.push(id);
      };
      push(explicitParentId);
      if (source) {
        for (const ref of collectQueryRefs(source)) {
          push(resultIdToLogicalId.get(ref));
        }
      }
      return out;
    };

    for (const b of bindings) {
      const q = queryMap.get(b.queryId);
      if (!q) continue;
      items.push(buildAppearanceRow(b, q, brain, parentsFor, queryMap.get(q.parentId ?? "")));
    }

    for (const nq of namedQueries) {
      // The structural lane is exactly the producers that materialize topology
      // from a source — which is now exactly the remote ones. Sinks score nodes
      // already in the scene and belong to the named lane.
      const nodeIds = compoundResultNodeIds(nq, status);
      const st = status[nq.handle] ?? {};
      const running = runningHandles[nq.handle] === true;
      const displayStatus = deriveDisplayStatus(st, running);

      if (nq.producer.kind === "remote") {
        items.push(buildStructuralRow(nq, nq.producer.plan, nodeIds, displayStatus, st));
      } else {
        items.push(buildNamedRow(nq, nodeIds, displayStatus, st, parentsFor, brain));
      }
    }

    return items;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `sinkMatches` says when to look again; the rows read it through the result registry
  }, [bindings, namedQueries, status, runningHandles, brain, queryMap, sinkMatches]);
};
