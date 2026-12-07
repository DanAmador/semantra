import type { NamedQuery } from "@/entities/query/model/namedQuery";

/** Whether a producer must be re-materialized on scene mount, since the hydrated doc only persists definitions, not graph payloads. Kept a pure selector so the round-trip test can assert re-fetch is wired. */
const isRestorableOnMount = (q: NamedQuery, allQueries: readonly NamedQuery[]): boolean => {
  if (q.producer.kind === "compound") return true;
  if (q.producer.kind === "remote") {
    if (!q.parentId) return true;
    const parent = allQueries.find((pq) => pq.id === q.parentId);
    return parent?.producer.kind !== "compound";
  }
  return false;
};

export const selectRestorableQueries = (
  queries: readonly NamedQuery[]
): NamedQuery[] => queries.filter((q) => isRestorableOnMount(q, queries));

/** Disabled durable queries survive in docs but must not run on mount. */
export const shouldRunRestorableQueryOnMount = (q: NamedQuery): boolean =>
  q.enabled !== false;
