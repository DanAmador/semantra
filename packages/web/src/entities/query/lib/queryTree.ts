import type { NamedQuery } from "@/entities/query/model/namedQuery";

/**
 * Depth-first search over `queries` AND their compound children — a compound's
 * children hold their own status/results but aren't top-level rows
 * (`namedQueryStore`'s `queries` array), so any "find the query that..." walk
 * needs to look inside `producer.kind === "compound"` nodes too. Single shared
 * implementation for what were two near-duplicate private walkers
 * (`namedQueryStore.ts`'s `findQueryByHandle`,
 * `useAutoFrameOnResult.ts`'s result-id lookup) before task 09's fix round 1.
 */
export const findQueryWhere = (
  queries: readonly NamedQuery[],
  predicate: (query: NamedQuery) => boolean
): NamedQuery | undefined => {
  for (const query of queries) {
    if (predicate(query)) return query;
    if (query.producer.kind === "compound") {
      const found = findQueryWhere(query.producer.children, predicate);
      if (found) return found;
    }
  }
  return undefined;
};
