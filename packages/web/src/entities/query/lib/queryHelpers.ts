import type { NamedQuery } from "../model/namedQuery";

/** Index a query list by id. Replaces the `new Map(queries.map((q) => [q.id, q]))` idiom. */
export const queryMapById = (queries: readonly NamedQuery[]): Map<string, NamedQuery> =>
  new Map(queries.map((q) => [q.id, q]));

/** Collect every query handle. Replaces the `new Set(queries.map((q) => q.handle))` idiom. */
export const queryHandleSet = (queries: readonly NamedQuery[]): Set<string> =>
  new Set(queries.map((q) => q.handle));
