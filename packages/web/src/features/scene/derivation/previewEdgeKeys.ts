import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { NamedQuery, NamedQueryStatus } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { resolveProducerTargets } from "@/features/scene/derivation/resolveProducerTargets";

/**
 * Edge keys to co-highlight when a query's result is previewed (hover): prefer
 * edges the query explicitly resolves. Deliberately no incident-edge fallback
 * — previewing a node must never grow into its graph neighbourhood.
 */
export const previewEdgeKeysForQuery = (
  queryId: string,
  _nodeIds: readonly string[],
  brain: GraphologyBrain
): string[] => {
  const query = useNamedQueryStore
    .getState()
    .queries.find((q) => q.id === queryId);

  if (query) {
    try {
      // Producer-kind dispatch goes through the shared resolveProducerTargets
      // seam; generators/compounds are node-only, so their edges are empty and
      // we fall through to the induced subgraph below.
      const edges = resolveProducerTargets(brain, query)?.edges;
      if (edges && edges.size > 0) return [...edges];
    } catch {
      // Fall through to the induced-subgraph edges below.
    }

    const ownedEdges = materializedEdgeKeys(query, useNamedQueryStore.getState().status);
    if (ownedEdges.length > 0) return ownedEdges;
  }

  return [];
};

export interface QueryOwnedPreview {
  nodeIds: string[];
  edgeKeys: string[];
}

/**
 * Exact materialized payload belonging to one logical registry row. A connector
 * compound may contain a seed prerequisite plus an expand leaf; the seed is not
 * part of the logical Expand preview, so only expand leaves contribute there.
 */
export const queryOwnedPreviewForQuery = (
  queryId: string
): QueryOwnedPreview | undefined => {
  const store = useNamedQueryStore.getState();
  const query = store.queries.find((candidate) => candidate.id === queryId);
  if (!query) return undefined;

  const nodeIds = new Set<string>();
  const edgeKeys = new Set<string>();
  const addStatus = (status: NamedQueryStatus | undefined) => {
    for (const materialization of status?.materializations ?? []) {
      for (const node of materialization.payload.nodes) nodeIds.add(String(node.id));
      for (const edge of materialization.payload.links) edgeKeys.add(String(edge.id));
    }
  };

  if (query.producer.kind === "compound") {
    const expandLeaves = query.producer.children.filter(
      (child) =>
        child.producer.kind === "remote" &&
        child.producer.plan.operation.kind === "lookup" &&
        child.producer.plan.operation.depth > 0
    );
    // Connector expand's seed is a materialization prerequisite, not part of
    // its displayed/hovered result. Other compounds retain their own normal
    // compound result through the registry-row fallback below.
    if (expandLeaves.length === 0) return undefined;
    expandLeaves.forEach((child) => {
      addStatus(store.status[child.handle]);
      // Legacy graph-context expansions gave the expand leaf the same id as
      // its parent, so the materialization seam stored this payload on the
      // parent status. Read that one compatibility location only.
      if (child.id === query.id) addStatus(store.status[query.handle]);
    });
  } else if (query.producer.kind === "remote") {
    addStatus(store.status[query.handle]);
  } else {
    return undefined;
  }

  return { nodeIds: [...nodeIds], edgeKeys: [...edgeKeys] };
};

/** Exact links returned by a materializing query. */
const materializedEdgeKeys = (
  query: NamedQuery,
  statusByHandle: Record<string, NamedQueryStatus>
): string[] => {
  const keys = new Set<string>();
  const visit = (current: NamedQuery) => {
    const status = statusByHandle[current.handle];
    for (const materialization of status?.materializations ?? []) {
      for (const edge of materialization.payload.links) keys.add(String(edge.id));
    }
    if (current.producer.kind === "compound") current.producer.children.forEach(visit);
  };
  visit(query);
  return [...keys];
};
