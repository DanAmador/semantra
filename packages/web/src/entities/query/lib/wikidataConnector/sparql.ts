export const WIKIDATA_ENTITY_PREFIX = "http://www.wikidata.org/entity/";
export const WIKIMEDIA_API_USER_AGENT = "SemanticGraphDemo/1.0 (https://github.com/DanAmador/semantic-graph)";
export const DEFAULT_LIMIT = 80;

/**
 * Builds fetch headers for a Wikimedia REST/SPARQL request. On the server (SSR),
 * where the browser User-Agent isn't sent, it attaches the required
 * `Api-User-Agent` identifier. Pass `accept` when the endpoint needs a specific
 * content type (e.g. `"application/sparql-results+json"`).
 */
export const wikimediaHeaders = (accept?: string): Record<string, string> => {
  const headers: Record<string, string> = accept ? { Accept: accept } : {};
  if (typeof window === "undefined") {
    headers["Api-User-Agent"] = WIKIMEDIA_API_USER_AGENT;
  }
  return headers;
};

export type SparqlRow = Record<string, unknown>;

export const asString = (value: unknown): string | undefined => {
  if (value == null) return undefined;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (typeof value === "object" && "value" in value) {
    return asString((value as { value?: unknown }).value);
  }
  return undefined;
};

export interface SparqlResultsJson {
  results?: { bindings?: Array<Record<string, { value?: unknown }>> };
}

/**
 * Flatten raw WDQS bindings into `{ var: value }` rows.
 *
 * We deliberately do NOT use `wdk.simplify.sparqlResults`: it collapses every
 * `?<base><Suffix>` projection (`?neighborLabel`, `?propLabel`,
 * `?neighborInstanceLabel`, …) into a nested object on the base var and drops the
 * flat `*Label`/`*Description` keys — so the human labels the query fetched are
 * thrown away and node/edge identity falls back to bare Q/P ids. Reading the raw
 * bindings keeps each projected var as its own value, so the label-service output
 * stays human-parseable. Values flow through `asString`, which already handles the
 * `{ value }` cell shape.
 */
/** The rows of a SPARQL answer. */
export const readSparqlRows = async (response: Response): Promise<SparqlRow[]> =>
  simplifyBindings((await response.json()) as SparqlResultsJson);

export const simplifyBindings = (raw: SparqlResultsJson): SparqlRow[] =>
  (raw.results?.bindings ?? []).map((binding) => {
    const row: SparqlRow = {};
    for (const key of Object.keys(binding)) {
      row[key] = binding[key]?.value;
    }
    return row;
  });

export type ExpandDirection = "out" | "in" | "both";

/**
 * Upper bound on rows one batched expand may pull. A `VALUES ?item {…}` fan-out
 * with a high per-item limit is exactly the shape that 502/504s the public WDQS
 * (see wikidataPathfinder), so the batch cap is clamped here and the per-item
 * limit is re-applied client-side in `buildBatchPayload`.
 */
export const BATCH_EXPAND_HARD_CAP = 500;

/** Max entities per batched WDQS request; callers chunk larger sets. */
export const MAX_EXPAND_BATCH = 25;

/**
 * Batched one-hop neighbor query: the single-node neighbor-query shape widened to
 * many source nodes via `VALUES ?item {…}`, so N node expansions cost ONE WDQS
 * request instead of N. `?item` is projected so each row is attributable back to
 * its source node (see {@link "./payload".buildBatchPayload}).
 */
export const buildBatchExpandQuery = (
  entityIds: readonly string[],
  limit = DEFAULT_LIMIT,
  direction: ExpandDirection = "both"
) => {
  const values = entityIds.map((id) => `wd:${id}`).join(" ");
  const outBlock = `
    {
      ?item ?directClaim ?neighbor .
      ?prop wikibase:directClaim ?directClaim .
      BIND("out" AS ?direction)
    }`;
  const inBlock = `
    {
      ?neighbor ?directClaim ?item .
      ?prop wikibase:directClaim ?directClaim .
      BIND("in" AS ?direction)
    }`;
  const edges =
    direction === "out"
      ? outBlock
      : direction === "in"
        ? inBlock
        : `${outBlock}\n      UNION${inBlock}`;
  const cap = Math.max(
    1,
    Math.min(limit * Math.max(1, entityIds.length), BATCH_EXPAND_HARD_CAP)
  );
  return `
SELECT ?item ?prop ?propLabel ?neighbor ?neighborLabel ?neighborInstance ?neighborInstanceLabel ?direction WHERE {
  {
    SELECT ?item ?prop ?neighbor ?direction WHERE {
      VALUES ?item { ${values} }${edges}
      FILTER(STRSTARTS(STR(?neighbor), "${WIKIDATA_ENTITY_PREFIX}Q"))
    }
    LIMIT ${cap}
  }
  OPTIONAL { ?neighbor wdt:P31 ?neighborInstance . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul" . }
}
`;
};

export const buildPathInstanceQuery = (qids: readonly string[]): string => {
  const values = qids.map((qid) => `wd:${qid}`).join(" ");
  return `
SELECT ?item ?itemInstance ?itemInstanceLabel WHERE {
  VALUES ?item { ${values} }
  OPTIONAL { ?item wdt:P31 ?itemInstance . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul" . }
}
`;
};
