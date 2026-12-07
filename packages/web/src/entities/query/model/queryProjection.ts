import type { NamedQuery } from "./namedQuery";

// A pure projection of the active query set: filter, count, or derive a flag. The single
// unified read model for "the UI = f(queries)". Define at module level for referential
// stability through `useQueryProjection`.
export type QueryProjection<T> = (queries: readonly NamedQuery[]) => T;

// "Query the queries": the subset matching a predicate; compose at module level for stability.
export const whereQueries =
  (predicate: (query: NamedQuery) => boolean): QueryProjection<NamedQuery[]> =>
  (queries) =>
    queries.filter(predicate);

/** Does any query match? — the projection behind a boolean toggle's on-state. */
export const anyQuery =
  (predicate: (query: NamedQuery) => boolean): QueryProjection<boolean> =>
  (queries) =>
    queries.some(predicate);

/** The active query id, or null if none is active. */
export const selectActiveQueryId: QueryProjection<string | null> = (queries) => {
  const active = queries.find((q) => q.active === true);
  return active?.id ?? null;
};
