import { collectQueryRefs } from "./collectQueryRefs";
import { resultIdForNamedQuery, type NamedQuery } from "./namedQuery";

// Returns every query whose definition relies on `query`, transitively. A dependency is either
// an executable `@handle` reference or explicit provenance (`parentId`).
export const collectQueryDependents = (
  query: NamedQuery,
  queries: readonly NamedQuery[],
): NamedQuery[] => {
  const dependents: NamedQuery[] = [];
  const seen = new Set([query.id]);
  const pending = [query];

  while (pending.length > 0) {
    const parent = pending.shift()!;
    const parentResultId = resultIdForNamedQuery(parent);
    for (const candidate of queries) {
      if (
        seen.has(candidate.id) ||
        (candidate.parentId !== parent.id &&
          (candidate.producer.kind !== "pipeline" ||
            !collectQueryRefs(candidate.producer.source, candidate.producer.effectors).has(
              parentResultId,
            )))
      ) {
        continue;
      }
      seen.add(candidate.id);
      dependents.push(candidate);
      pending.push(candidate);
    }
  }

  return dependents;
};
