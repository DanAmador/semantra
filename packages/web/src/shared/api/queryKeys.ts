/**
 * Central registry of React Query key factories. Hooks that read or invalidate
 * server state should derive their cache key from one of these.
 */

export type WikidataSummaryQueryKey = readonly ["wikidata", "summary", string];
export const wikidataSummaryQueryKey = (title: string): WikidataSummaryQueryKey =>
  ["wikidata", "summary", title];

export type WikidataSitelinkQueryKey = readonly ["wikidata", "sitelink", string];
export const wikidataSitelinkQueryKey = (qid: string): WikidataSitelinkQueryKey =>
  ["wikidata", "sitelink", qid];

export type WikidataSearchQueryKey = readonly ["wikidata", "search", string];
export const wikidataSearchQueryKey = (term: string): WikidataSearchQueryKey =>
  ["wikidata", "search", term];

/** Sorted inside the factory so id order never fragments the cache entry. */
export type WikidataLabelsQueryKey = readonly ["wikidata", "labels", string];
export const wikidataLabelsQueryKey = (qids: string[]): WikidataLabelsQueryKey =>
  ["wikidata", "labels", [...qids].sort().join(",")];

/** Sorted inside the factory, same rationale as wikidataLabelsQueryKey. */
export type WikidataInstanceLabelsQueryKey = readonly ["wikidata", "instance-labels", string];
export const wikidataInstanceLabelsQueryKey = (
  qids: string[],
): WikidataInstanceLabelsQueryKey => ["wikidata", "instance-labels", [...qids].sort().join(",")];

/** Reserved for the entity metadata panel; added now for key stability. */
export type WikidataEntityMetaQueryKey = readonly ["wikidata", "meta", string];
export const wikidataEntityMetaQueryKey = (qid: string): WikidataEntityMetaQueryKey =>
  ["wikidata", "meta", qid];

/** Neighbor-expansion SPARQL rows, keyed by entity+limit+direction so repeat expansions dedupe/cache instead of re-hitting WDQS. */
export type WikidataExpandQueryKey = readonly ["wikidata", "expand", string, number, string];
export const wikidataExpandQueryKey = (
  entityId: string,
  limit: number,
  direction: string,
): WikidataExpandQueryKey => ["wikidata", "expand", entityId, limit, direction];

/**
 * Pathfinder frontier-expansion rows, keyed by the id chunk + predicate set one
 * WDQS frontier query traverses. Sorted inside the factory on BOTH axes (ids and
 * predicates), same rationale as wikidataLabelsQueryKey: the query result depends
 * only on the id SET and predicate SET, not their argument order, so two
 * logically identical frontier requests -- from either BFS side, or from a wholly
 * separate `findWikidataPath` call -- hit the same cache entry instead of
 * re-querying WDQS.
 */
export type WikidataFrontierQueryKey = readonly ["wikidata", "frontier", string, string];
export const wikidataFrontierQueryKey = (
  ids: readonly string[],
  predicates: readonly string[],
): WikidataFrontierQueryKey => [
  "wikidata",
  "frontier",
  [...ids].sort().join(","),
  [...predicates].sort().join(","),
];

// Simulation semantic sink embeddings
export type SinkEmbeddingsQueryKey = readonly [
  "sink-embeddings",
  string | undefined,
  string,
  string,
  string,
];
export const sinkEmbeddingsRootKey = ["sink-embeddings"] as const;
export const sinkEmbeddingsQueryKey = (
  sourceId: string | undefined,
  sinkId: string,
  queryText: string,
  thresholdFixed3: string,
): SinkEmbeddingsQueryKey => [
  ...sinkEmbeddingsRootKey,
  sourceId,
  sinkId,
  queryText,
  thresholdFixed3,
];

// Wikidata vector similarity (content-addressed by service version + lang + query).
export const wikidataVectorRootKey = ["wikidata-vector"] as const;
export const wikidataVectorScoreQueryKey = (signature: string, chunk: string[]) =>
  [...wikidataVectorRootKey, signature, chunk] as const;

