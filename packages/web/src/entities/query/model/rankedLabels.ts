import type { NamedQuery } from "./namedQuery";

/**
 * A `label` query that also numbers what it names: the order of its `byId` source is the rank, so
 * "1. Crash" on the graph is the first line of the list it came from (an Ask answer).
 */
export const isRankedLabelQuery = (query: Pick<NamedQuery, "action" | "params">): boolean =>
  query.action === "label" && query.params?.ranked === true;

const NO_RANKS: ReadonlyMap<string, number> = new Map();

/** The rank, from 1, of every node a switched-on ranked label query names. The newest query wins. */
export const labelRanksOf = (queries: readonly NamedQuery[]): ReadonlyMap<string, number> => {
  let ranks: Map<string, number> | null = null;
  for (const query of queries) {
    if (query.enabled === false || !isRankedLabelQuery(query)) continue;
    if (query.producer.kind !== "pipeline" || query.producer.source.kind !== "byId") continue;
    ranks ??= new Map();
    for (const [at, id] of query.producer.source.ids.entries()) ranks.set(id, at + 1);
  }
  return ranks ?? NO_RANKS;
};
