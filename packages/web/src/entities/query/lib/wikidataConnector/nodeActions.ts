import { parseWikidataEntityId } from "./identity";


import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import { useGraphStore } from "@/entities/brain/store";
import { queryHandleSet } from "@/entities/query/lib/queryHelpers";
import { queryResultNodeIds } from "@/entities/query/lib/queryResultRegistry";
import { runNamedQuery } from "@/entities/query/lib/runNamedQuery";
import type {
  NodeContextAction,
  NodeContextActionContext,
} from "@/entities/query/model/connector";
import {
  resultIdForNamedQuery,
  userQueryLabelsDefault,
  type NamedQuery,
  uniqueHandle,
} from "@/entities/query/model/namedQuery";
import {
  DEFAULT_SINK_LIMIT,
  anchorSinkDescriptorId,
} from "@/entities/query/model/semanticQuery";
import { semanticSinkQueryResultId } from "@/entities/query/model/sinkResultId";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { startSemanticExpansionFan } from "@/features/interaction/lib/semanticExpansionFan";
import { isWebAddress } from "@/features/scene/panels/modules/NodeDetails/nodeLink";
import { openAddress } from "@/shared/host/openAddress";
import { errorMessage } from "@/shared/lib/errors";


/** The QID + source binding for a graph node, resolved from the live brain. */
export const resolveNodeIdentity = (
  ctx: NodeContextActionContext
): { entityId: string; sourceId: string; nodeLabel?: string } | null => {
  const graph = useGraphStore.getState().brain.graph;
  const attrs = graph.hasNode(ctx.nodeId)
    ? graph.getNodeAttributes(ctx.nodeId)
    : undefined;
  const entityId = parseWikidataEntityId(attrs?.properties?.wikidataId ?? ctx.nodeId);
  if (!entityId) return null;
  // Prefer the node's own source binding (the persisted UUID, set by R4); fall
  // back to the menu-supplied sourceId.
  const sourceId = (attrs?.properties?.sourceId as string | undefined) ?? ctx.sourceId;
  return { entityId, sourceId, nodeLabel: attrs?.label };
};

const snapshotNodeIds = (brain: GraphologyBrain): Set<string> => {
  const ids = new Set<string>();
  const graph = brain.graph as unknown as {
    forEachNode?: (callback: (nodeId: string) => void) => void;
  };
  graph.forEachNode?.((nodeId) => ids.add(String(nodeId)));
  return ids;
};

/** The materializing query that made this node available for a node-menu action. */
const queryOwningNode = (
  nodeId: string,
  sourceId: string,
  queries: readonly NamedQuery[],
): NamedQuery | undefined =>
  queries.find((query) => {
    const producer = query.producer;
    const sourceMatches =
      producer.kind === "remote"
        ? producer.plan.sourceId === sourceId
        : producer.kind === "compound"
          ? producer.children.some(
              (child) =>
                child.producer.kind === "remote" &&
                child.producer.plan.sourceId === sourceId,
            )
          : false;
    return sourceMatches && queryResultNodeIds(resultIdForNamedQuery(query)).has(nodeId);
  });

/**
 * Expand a Wikidata node through one durable lookup plan.
 */
export const expandWikidataNode = async (ctx: NodeContextActionContext): Promise<void> => {
  const identity = resolveNodeIdentity(ctx);
  if (!identity) return;
  const { entityId, sourceId, nodeLabel } = identity;
  const brain = useGraphStore.getState().brain;
  const store = useNamedQueryStore.getState();
  const id = `wikidata:expand:${entityId}`;
  const owner = queryOwningNode(ctx.nodeId, sourceId, store.queries);
  let namedQuery = store.queries.find((q) => q.id === id);
  const producer = {
    kind: "remote" as const,
    plan: { kind: "remote" as const, connectorId: "wikidata" as const, sourceId, sourceName: "Wikidata", operation: { kind: "lookup" as const, entity: { id: entityId, label: nodeLabel || entityId }, depth: 1 as const, direction: "both" as const, limit: 80 } },
  };
  if (!namedQuery) {
    const taken = queryHandleSet(store.queries);
    const label = nodeLabel ? `Expand: ${nodeLabel}` : `Expand Wikidata: ${entityId}`;
    namedQuery = {
      id,
      handle: uniqueHandle(`wikidata_expand_${entityId.toLowerCase()}`, taken),
      label,
      origin: "user",
      // #150: this mints as one durable `lookup` plan, not an `expand` operation (see the plan
      // built above), so the `"expand"` gesture tells the shared rule to open unlabelled
      // anyway (single source of truth in `userQueryLabelsDefault`). Only on mint: a repeat
      // expand keeps whatever the user has since chosen with `T`.
      labelsEnabled: userQueryLabelsDefault(producer, "expand"),
      // The expanded node exists only because this query materialized it. Keep
      // that ownership edge durable so removal can warn and cascade instead of
      // leaving an orphaned expand descriptor behind.
      parentId: owner?.id,
      producer,
    } satisfies NamedQuery;
    store.upsert(namedQuery);
  } else {
    if ((owner && namedQuery.parentId !== owner.id) || namedQuery.producer.kind !== "remote") {
      namedQuery = {
        ...namedQuery,
        ...(owner && namedQuery.parentId !== owner.id ? { parentId: owner.id } : {}),
        producer,
      };
      store.upsert(namedQuery);
    }
  }

  store.setStatus(namedQuery.handle, { state: "running", enabled: true });
  // Some narrow unit-test brains expose only the methods needed by the query
  // action. In that shape there is no observable topology delta, so simply skip
  // the optional motion enhancement rather than coupling materialization to it.
  const nodeIdsBefore = snapshotNodeIds(brain);
  try {
    await runNamedQuery(namedQuery, { brain, sourceId });
    const nodeIdsAfter = snapshotNodeIds(brain);
    if (nodeIdsAfter.size > 0) {
      const newNodeIds = new Set(
        Array.from(nodeIdsAfter).filter((nodeId) => !nodeIdsBefore.has(nodeId)),
      );
      startSemanticExpansionFan({
        brain,
        parentId: ctx.nodeId,
        newNodeIds,
        expansionQueryId: namedQuery.id,
      });
    }
  } catch (error) {
    store.setStatus(namedQuery.handle, {
      state: "error",
      error: errorMessage(error, "Wikidata expand failed"),
      enabled: false,
    });
  }
};

/**
 * Mint (or reuse) a node-anchored semantic sink (EC5): "pull everything similar
 * to THIS node". The anchor entity id is carried in the query id itself
 * (`anchorSinkDescriptorId`) — `useSemanticQueryDescriptors` reads it back and
 * surfaces `anchorNodeId` + `mode: "sink"` on the descriptor, so scoring routes
 * to the local-cosine path (`scoreAnchorSimilarity`), no query embed needed.
 * A `gen: "semantic"` producer keeps the sink a first-class, serializable query
 * on the same store channel `expandWikidataNode` uses.
 */
export const anchorSinkFromNode = (ctx: NodeContextActionContext): void => {
  const identity = resolveNodeIdentity(ctx);
  if (!identity) return;
  const { entityId, nodeLabel } = identity;
  const store = useNamedQueryStore.getState();
  const id = anchorSinkDescriptorId(entityId);
  // Same entity → same anchor sink; reuse rather than mint a duplicate.
  if (store.queries.some((q) => q.id === id)) return;

  const taken = queryHandleSet(store.queries);
  const label = nodeLabel
    ? `Similar to ${nodeLabel}`
    : `Similar to ${entityId}`;
  const namedQuery: NamedQuery = {
    id,
    handle: uniqueHandle(`wikidata_anchor_sink_${entityId.toLowerCase()}`, taken),
    label,
    // The store registers this sink's scored record under `named:sink:<sinkId>`
    // (SU1, keyed on the descriptor's `sinkId` = this query id). Without the
    // explicit override, `resultIdForNamedQuery` would default a semantic
    // generator to `named:generator:<id>` — a second id nothing writes to, so
    // `@handle` refs and the SU2 evaluateTraversal branch would read empty.
    resultId: semanticSinkQueryResultId(id),
    origin: "user",
    producer: {
      kind: "sink",
      // Display label only — the anchor path ignores query text (it scores
      // locally against the anchor's vector).
      text: nodeLabel ?? entityId,
      threshold01: 0.5,
      limit: DEFAULT_SINK_LIMIT,
      scope: "attached-scene",
    },
  };
  store.upsert(namedQuery);
};

/** The node's Wikidata page: the address it carries, else one made from its entity id; null for a node with neither. */
const wikidataPageOf = (node: BrainNodeAttributes): string | null => {
  const carried = node.properties?.wikidataUrl;
  if (isWebAddress(carried)) return carried.trim();
  const entityId = parseWikidataEntityId(node.properties?.wikidataId);
  return entityId ? `https://www.wikidata.org/wiki/${entityId}` : null;
};

/**
 * Node-context actions the Wikidata connector contributes to the canvas menu
 * (N4). Data-only (F12): `run` drives side effects through global stores — no JSX.
 */
export const wikidataNodeContextActions: NodeContextAction[] = [
  {
    id: "wikidata:view",
    label: "View in Wikidata",
    role: "open",
    title: "Opens in a new tab",
    href: wikidataPageOf,
    run: (ctx) => {
      const identity = resolveNodeIdentity(ctx);
      if (identity) openAddress(`https://www.wikidata.org/wiki/${identity.entityId}`);
    },
  },
  {
    id: "wikidata:anchor-sink",
    label: "Gather similar nodes",
    run: anchorSinkFromNode,
  },
];
