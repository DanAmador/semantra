import { queryResultNodeIds } from "@/entities/query/lib/queryResultRegistry";
import {
  resultIdForNamedQuery,
  type NamedQuery,
  type NamedQueryStatus,
} from "@/entities/query/model/namedQuery";

/**
 * A query's own materialized node ids, handling the compound/expand-leaf
 * nuance (a compound's children materialize under their OWN handles, never
 * the parent's — see `sequencePlayer.ts`'s `hasCachedPayload` for the same
 * caveat). Lives in `entities/query/lib` (moved out of the React hook module
 * `useQueryRegistry.ts` in task 09's fix round 1) so both the Scene Queries
 * registry panel and `namedQueryStore.ts`'s `recomputeCompoundCount` — which
 * had re-derived this exact same node-id union by hand — and
 * `sequencePlayer.ts`'s block-entry framing can share one implementation.
 * The seed in a connector expansion is a fetch prerequisite, not its result.
 */
export const compoundResultNodeIds = (
  query: NamedQuery,
  statusByHandle: Record<string, NamedQueryStatus>
): string[] => {
  if (query.producer.kind !== "compound") {
    return [...queryResultNodeIds(resultIdForNamedQuery(query))];
  }
  const expandLeaves = query.producer.children.filter(
    (child) =>
      child.producer.kind === "remote" &&
      child.producer.plan.operation.kind === "lookup" &&
      child.producer.plan.operation.depth > 0
  );
  const resultChildren = expandLeaves.length > 0 ? expandLeaves : query.producer.children;
  const ids = new Set<string>();
  const addPayloadNodes = (status: NamedQueryStatus | undefined) => {
    for (const materialization of status?.materializations ?? []) {
      for (const node of materialization.payload.nodes) ids.add(String(node.id));
    }
  };
  for (const child of resultChildren) {
    for (const id of queryResultNodeIds(resultIdForNamedQuery(child))) ids.add(id);
    addPayloadNodes(statusByHandle[child.handle]);
    // Compatibility with pre-scoped graph-context expansions.
    if (child.id === query.id) addPayloadNodes(statusByHandle[query.handle]);
  }
  return [...ids];
};
