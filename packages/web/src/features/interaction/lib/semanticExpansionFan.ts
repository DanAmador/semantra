import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { connectorForNode } from "@/entities/query/lib/connectorRuntime";
import { executeSemanticSearch } from "@/entities/query/lib/semanticSearchDispatch";
import { isPid, isQid } from "@/entities/query/lib/wikidataConnector/ids";
import { ensureEntityVectors } from "@/entities/query/lib/wikidataVectorClient";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import type { ExpansionFanItem } from "@/features/interaction/lib/expansionFan";
import {
  planPropertySectorGeometry,
  type PropertySectorGeometry,
} from "@/features/interaction/lib/propertySectorGeometry";
import { upsertLocalizedTugs } from "@/features/scene/derivation/attractTugLowering";
import { planBranchSectors } from "@/features/scene/graph/simulation/lib/branchSectorLayout";
import { useSimulationConfigStore } from "@/shared/store";

const FALLBACK_DURATION_MS = 520;
const REFINEMENT_DURATION_MS = 380;
const REFINEMENT_WINDOW_MS = 2_000;
const FAN_RADIUS01 = 0.35;
const VECTOR_BUDGET = 64;

const abortByExpansionId = new Map<string, AbortController>();

useSimulationConfigStore.subscribe((state, previous) => {
  if (previous.semanticExpansionEnabled && !state.semanticExpansionEnabled) {
    for (const abort of abortByExpansionId.values()) abort.abort();
    abortByExpansionId.clear();
  }
});

const EMPTY_PROPERTY_GEOMETRY: PropertySectorGeometry = {
  orderByPropertyId: new Map(),
  salienceByPropertyId: new Map(),
};

const sourceIdFor = (attrs: Record<string, unknown>) => {
  const properties = attrs.properties as Record<string, unknown> | undefined;
  const sourceId = properties?.sourceId ?? attrs.sourceId;
  return typeof sourceId === "string" ? sourceId : undefined;
};

const relationshipKeyFor = (attrs: Record<string, unknown>) => {
  const value = attrs.type ?? attrs.label ?? attrs.kind;
  return typeof value === "string" && value.length > 0 ? value : "other";
};

const wikidataPropertyIdFor = (attrs: Record<string, unknown>) => {
  const properties = attrs.properties as Record<string, unknown> | undefined;
  const value = properties?.wikidataPropertyId;
  return typeof value === "string" && isPid(value) ? value : undefined;
};

const wikidataEntityIdFor = (attrs: Record<string, unknown>) => {
  const properties = attrs.properties as Record<string, unknown> | undefined;
  const value = properties?.wikidataId;
  return typeof value === "string" && isQid(value) ? value : undefined;
};

export const directNewExpansionItems = (
  brain: GraphologyBrain,
  parentId: string,
  newNodeIds: ReadonlySet<string>,
): ExpansionFanItem[] => {
  const items = new Map<string, ExpansionFanItem>();
  brain.graph.forEachEdge((_, attrs, source, target) => {
    const childId = source === parentId ? target : target === parentId ? source : null;
    if (!childId || !newNodeIds.has(childId)) return;
    const typedAttrs = attrs as unknown as Record<string, unknown>;
    const current = items.get(childId);
    const propertyId = wikidataPropertyIdFor(typedAttrs);
    const relationshipKey = propertyId ?? relationshipKeyFor(typedAttrs);
    if (!current || relationshipKey.localeCompare(current.relationshipKey) < 0) {
      items.set(childId, { nodeId: childId, relationshipKey, ...(propertyId ? { propertyId } : {}) });
    }
  });
  return Array.from(items.values()).sort((left, right) => left.nodeId.localeCompare(right.nodeId));
};

const propertySectorGeometryFromVectors = (
  parentWikidataId: string,
  items: readonly ExpansionFanItem[],
  vectors: ReadonlyMap<string, Float32Array>,
) => {
  const propertyIds = Array.from(new Set(items.flatMap((item) => item.propertyId ? [item.propertyId] : []))).sort();
  return planPropertySectorGeometry(
    vectors.get(parentWikidataId),
    propertyIds.map((propertyId) => ({
      propertyId,
      childCount: items.filter((item) => item.propertyId === propertyId).length,
      vector: vectors.get(propertyId),
    })),
  );
};

const withPropertyGeometry = (
  items: readonly ExpansionFanItem[],
  geometry: PropertySectorGeometry,
) => items.map((item) => {
  if (!item.propertyId) return item;
  const sectorOrder = geometry.orderByPropertyId.get(item.propertyId);
  const sectorSalience = geometry.salienceByPropertyId.get(item.propertyId);
  return {
    ...item,
    ...(sectorOrder !== undefined ? { sectorOrder } : {}),
    ...(sectorSalience !== undefined ? { sectorSalience } : {}),
  };
});

const enqueueFan = (
  brain: GraphologyBrain,
  parentId: string,
  items: readonly (ExpansionFanItem & { vector?: Float32Array })[],
  durationMs: number,
) => {
  const config = useSimulationConfigStore.getState();
  const sectors = planBranchSectors({
    parentId,
    children: items.map((item) => ({
      id: item.nodeId,
      degree: brain.graph.hasNode(item.nodeId) ? brain.graph.edges(item.nodeId).length : 0,
    })),
    dimensionality: config.dimensionality,
  });
  const startedAt = Date.now();
  const descriptors = items.map((item) => {
    const sector = sectors.get(item.nodeId)!;
    return {
    id: `semantic-expansion:${parentId}:${item.nodeId}`,
    targetNodeId: parentId,
    nodeIds: [item.nodeId],
    direction: "out" as const,
    durationMs,
    startedAt,
    strength01: config.semanticExpansionStrength01,
    damping01: 0.55,
    radius01: Math.min(1, sector.radius / 420) ?? FAN_RADIUS01,
    targetDirection: sector.direction,
  }; });
  upsertLocalizedTugs(descriptors);
};

/**
 * Start immediate deterministic fan motion, then refine in place once the owning
 * connector returns bounded parent-to-child semantic scores. Runtime-only: it
 * never changes graph data, query definitions, or persisted workspace state.
 */
export const startSemanticExpansionFan = ({
  brain,
  parentId,
  newNodeIds,
  expansionQueryId,
}: {
  brain: GraphologyBrain;
  parentId: string;
  newNodeIds: ReadonlySet<string>;
  /** Durable/transient query responsible for this expansion; omitted only for legacy callers. */
  expansionQueryId?: string;
}): void => {
  const config = useSimulationConfigStore.getState();
  if (!config.semanticExpansionEnabled || !brain.graph.hasNode(parentId)) return;
  const items = directNewExpansionItems(brain, parentId, newNodeIds);
  if (items.length === 0) return;
  const expansionId = expansionQueryId ?? `legacy:${parentId}`;
  abortByExpansionId.get(expansionId)?.abort();
  const startedAt = Date.now();
  enqueueFan(brain, parentId, items, FALLBACK_DURATION_MS);

  const parentAttrs = brain.graph.getNodeAttributes(parentId) as unknown as Record<string, unknown>;
  const sourceId = sourceIdFor(parentAttrs);
  const connector = connectorForNode(brain, parentId);
  const parentWikidataId = wikidataEntityIdFor(parentAttrs);
  const canScoreChildren = Boolean(
    sourceId &&
      connector?.capabilities.has("semantic") &&
      connector.semanticSearch &&
      (connector.storesMeaning?.(sourceId) ?? true),
  );
  // A valid Wikidata entity id plus direct PIDs is the connector-neutral proof
  // that this expansion can use Wikidata's vector sidecar. Do not couple this
  // interaction seam to a connector-id literal.
  const canPlanProperties = Boolean(
    parentWikidataId && items.some((item) => item.propertyId) && connector?.capabilities.has("semantic"),
  );
  if (!canScoreChildren && !canPlanProperties) return;

  const abort = new AbortController();
  abortByExpansionId.set(expansionId, abort);
  const childScores = canScoreChildren
    ? executeSemanticSearch(sourceId!, {
        queryText: typeof parentAttrs.label === "string" ? parentAttrs.label : parentId,
        anchorNodeId: parentId,
        nodeIds: items.map((item) => item.nodeId),
        limit: items.length,
        signal: abort.signal,
      }, connector!.id)
    : Promise.resolve(null);
  const childWikidataIds = items
    .map((item) => {
      const attrs = brain.graph.getNodeAttributes(item.nodeId) as unknown as Record<string, unknown>;
      return wikidataEntityIdFor(attrs);
    })
    .filter((id): id is string => id !== undefined)
    .sort();
  const propertyIds = items.flatMap((item) => item.propertyId ? [item.propertyId] : []).sort();
  const vectorIds = Array.from(new Set([
    ...(parentWikidataId ? [parentWikidataId] : []),
    ...propertyIds,
    ...childWikidataIds,
  ])).slice(0, VECTOR_BUDGET);
  const childVectors = parentWikidataId && vectorIds.length > 0
    ? ensureEntityVectors({ ids: vectorIds, signal: abort.signal })
    : Promise.resolve(new Map<string, Float32Array>());
  const propertyGeometry = canPlanProperties
    ? childVectors.then((vectors) => propertySectorGeometryFromVectors(parentWikidataId!, items, vectors))
    : Promise.resolve(EMPTY_PROPERTY_GEOMETRY);

  void Promise.allSettled([childScores, propertyGeometry, childVectors]).then(([scoreResult, geometryResult, vectorsResult]) => {
    if (!useSimulationConfigStore.getState().semanticExpansionEnabled) return;
    if (expansionQueryId) {
      const query = useNamedQueryStore.getState().queries.find((item) => item.id === expansionQueryId);
      if (!query || query.enabled === false) return;
    }
    if (!brain.graph.hasNode(parentId)) return;
    if (Date.now() - startedAt > REFINEMENT_WINDOW_MS) return;
    const activeItems = items.filter((item) => brain.graph.hasNode(item.nodeId));
    if (activeItems.length === 0) return;
    const geometry = geometryResult.status === "fulfilled"
      ? geometryResult.value
      : EMPTY_PROPERTY_GEOMETRY;
    const scores = scoreResult.status === "fulfilled" && scoreResult.value
      ? new Map(scoreResult.value.matches.map((match) => [match.nodeId, match.score]))
      : new Map<string, number>();
    const vectors = vectorsResult.status === "fulfilled" ? vectorsResult.value : new Map<string, Float32Array>();
    if (scores.size === 0 && geometry.orderByPropertyId.size === 0 && vectors.size === 0) return;
    enqueueFan(
      brain,
      parentId,
      withPropertyGeometry(activeItems, geometry).map((item) => ({
        ...item,
        ...(scores.has(item.nodeId) ? { score: scores.get(item.nodeId) } : {}),
        vector: wikidataEntityIdFor(brain.graph.getNodeAttributes(item.nodeId) as unknown as Record<string, unknown>)
          ? vectors.get(wikidataEntityIdFor(brain.graph.getNodeAttributes(item.nodeId) as unknown as Record<string, unknown>)!)
          : undefined,
      })),
      REFINEMENT_DURATION_MS,
    );
  }).finally(() => {
    if (abortByExpansionId.get(expansionId) === abort) {
      abortByExpansionId.delete(expansionId);
    }
  });
};
