import { findPath, type FrontierExpansion, type FrontierRow, type PathFrontier } from "@semantra/core";
import wdk from "wikibase-sdk/wikidata.org";

import { wikimediaHeaders } from "./wikidataConnector/sparql";
import { wdqsFetch } from "./wikidataConnector/wdqsFetch";
import {
  scoreWikidataSimilarity,
  type ScoreWikidataSimilarityParams,
  type WikidataSimilarityScore,
} from "./wikidataVectorClient";

import { queryClient } from "@/shared/api/queryClient";
import { wikidataFrontierQueryKey } from "@/shared/api/queryKeys";
import { now } from "@/shared/lib/deterministicClock";

/** Embedding scorer the beam ranks frontier candidates with; injectable so tests can stub it. Defaults to {@link scoreWikidataSimilarity}. */
export type SimilarityScorer = (
  params: ScoreWikidataSimilarityParams
) => Promise<WikidataSimilarityScore[]>;

/**
 * Bidirectional BFS over Wikidata: a single deep SPARQL query blows up past ~2 hops (504/502s), so we run many cheap 1-hop frontier queries from both endpoints and meet in the middle, keeping the explored set to ~2*b^(L/2) instead of b^L.
 * Each frontier node gets its own row budget ({@link PER_NODE_ROW_LIMIT}) so a hub can't starve chunk-mates; kept rows are an arbitrary server subset (no ORDER BY), so strict-mode order is not deterministic across runs. Beam mode ranks by embedding similarity instead, plus per-run jitter.
 */

const ENTITY_PREFIX = "http://www.wikidata.org/entity/";

/** Hard cap on rows per frontier query. Prevents OOM from famous entities' enormous reverse-edge degree (e.g. composer -> every work via P86). */
const FRONTIER_ROW_LIMIT = 8000;

/** Frontier nodes expanded per WDQS query (one HTTP round-trip); each gets its own {@link PER_NODE_ROW_LIMIT} sub-select budget so a hub can't starve chunk-mates. */
const FRONTIER_CHUNK_SIZE = 5;

/** Per-frontier-node row budget, derived from the chunk cap so the two can't drift. Excess rows are an arbitrary server subset (no ORDER BY, no client sort). */
const PER_NODE_ROW_LIMIT = Math.floor(FRONTIER_ROW_LIMIT / FRONTIER_CHUNK_SIZE);

/**
 * Wall-clock ceiling for one search, in ms.
 *
 * `maxHops` and `maxFrontier` bound the SEARCH SPACE but not the TIME: a hop can
 * issue up to `maxFrontier / FRONTIER_CHUNK_SIZE` WDQS round-trips, and WDQS
 * latency on high-degree entities is measured in tens of seconds. A live run of
 * Tokyo -> William Shakespeare spent 5+ minutes across 20 requests (one single
 * request took 80 s) and never returned, with nothing on screen the whole time.
 * Hitting this deadline is a bound like any other, so it reports the existing
 * `budgetExceeded` outcome — never a false `notFound`.
 */
export const DEFAULT_PATH_TIME_BUDGET_MS = 20_000;

/** Hub intermediates never routed through (e.g. every human -> Q5); pruning keeps paths meaningful and frontiers small. Not exhaustive. */
const HUB_QIDS = new Set([
  "Q5", // human
  "Q6581097", // male
  "Q6581072", // female
  "Q4167410", // Wikimedia disambiguation page
  "Q4167836", // Wikimedia category
  "Q13442814", // scholarly article
  "Q11424", // film (over-connected as a class)
  "Q5398426", // television series
  "Q482994", // album
]);

/** Default "meaningful relationship" predicates, always traversed; curated to keep the per-hop frontier cheap. Callers can extend via `extraPredicates`. */
const DEFAULT_PATH_PREDICATES: readonly string[] = [
  "P31", // instance of
  "P279", // subclass of
  "P361", // part of
  "P527", // has part
  "P131", // located in admin territory
  "P17", // country
  "P150", // contains admin territory
  "P276", // location
  "P30", // continent
  "P106", // occupation
  "P101", // field of work
  "P135", // movement
  "P136", // genre
  "P50", // author
  "P57", // director
  "P175", // performer
  "P86", // composer
  "P170", // creator
  "P127", // owned by
  "P749", // parent organization
  "P112", // founded by
  "P159", // headquarters location
  "P27", // country of citizenship
  "P937", // work location
  "P108", // employer
  "P69", // educated at
  "P155", // follows
  "P156", // followed by
];

export interface PathEdge {
  /** The triple subject (real Wikidata direction, regardless of search side). */
  subj: string;
  /** The triple object. */
  obj: string;
  /** Property id (Pxxx) connecting them. */
  prop: string;
}

export interface PathResult {
  /** Ordered QIDs from source to target inclusive. */
  nodes: string[];
  /** Edges along the path, in source→target order, each in its real direction. */
  edges: PathEdge[];
}

/**
 * Outcome of a bounded pathfinding run. `notFound` means a frontier was fully explored
 * within the hop/predicate bounds with nothing truncated (an honest "no path");
 * `budgetExceeded` means a bound was hit (frontier slice, beam discard, or a capped
 * per-node result) before finding one, so a path may still exist beyond the bounds.
 */
export type PathSearchResult =
  | { outcome: "found"; path: PathResult }
  | { outcome: "notFound" }
  | { outcome: "budgetExceeded" };

export type SemanticPathMode = "strict" | "beam";

export interface FindPathOptions {
  /** Max total hops before giving up (bidirectional → ~half per side). Default 6. */
  maxHops?: number;
  /** Cap on nodes expanded per frontier step (bounds query cost). Default 40. */
  maxFrontier?: number;
  /** Wall-clock ceiling for the whole search. Default {@link DEFAULT_PATH_TIME_BUDGET_MS}. */
  timeBudgetMs?: number;
  /** Extra predicate ids (Pxxx) to traverse beyond {@link DEFAULT_PATH_PREDICATES}. */
  extraPredicates?: readonly string[];
  semanticMode?: SemanticPathMode;
  intent?: string;
  beamWidth?: number;
  lang?: string;
  runOrdinal?: number;
  previousPathNodeSets?: string[][];
  /** Embedding scorer for beam ranking; defaults to the Wikidata vector client. */
  scoreSimilarity?: SimilarityScorer;
  signal?: AbortSignal;
}

type Direction = "in" | "out";

interface NeighborRow {
  from: string;
  neighbor: string;
  prop: string;
  dir: Direction;
}

const SEMANTIC_PATH_PREDICATE_BOOSTS = new Set([
  "P31",
  "P279",
  "P361",
  "P527",
  "P101",
  "P106",
  "P136",
]);

const tailId = (iri: string, letter: "Q" | "P"): string | null => {
  const match = iri.match(new RegExp(`${letter}\\d+$`));
  return match ? match[0] : null;
};

/**
 * One BFS frontier expansion: every allowed-predicate neighbor of `frontier`. Each node
 * gets its own `LIMIT` sub-select (UNION-ed) so a hub can't starve chunk-mates; the outer
 * `LIMIT` is a belt-and-braces cap. No `ORDER BY` (risks WDQS timeouts on a high-degree star).
 */
export const buildFrontierQuery = (
  frontier: readonly string[],
  predicates: readonly string[]
): string => {
  const preds = predicates.map((p) => `wdt:${p}`).join(" ");
  const hubs = [...HUB_QIDS].map((q) => `wd:${q}`).join(", ");
  const subSelects = frontier
    .map(
      (q) => `  {
    SELECT ?from ?neighbor ?pd ?dir WHERE {
      BIND(wd:${q} AS ?from)
      VALUES ?pd { ${preds} }
      { ?from ?pd ?neighbor . BIND("out" AS ?dir) }
      UNION
      { ?neighbor ?pd ?from . BIND("in" AS ?dir) }
      FILTER(STRSTARTS(STR(?neighbor), "${ENTITY_PREFIX}Q"))
      FILTER(?neighbor NOT IN (${hubs}))
    } LIMIT ${PER_NODE_ROW_LIMIT}
  }`
    )
    .join("\n  UNION\n");
  return `
SELECT ?from ?neighbor ?pd ?dir WHERE {
${subSelects}
} LIMIT ${FRONTIER_ROW_LIMIT}`;
};

/** Parses one WDQS frontier response into rows + the truncation flag in one pass. */
const parseFrontierResponse = (data: {
  results?: { bindings?: Array<Record<string, { value?: string }>> };
}): { rows: NeighborRow[]; truncated: boolean } => {
  const rows: NeighborRow[] = [];
  // A per-node sub-select returning its full row cap means WDQS truncated that node's neighbors.
  const rawCountByFrom = new Map<string, number>();
  for (const b of data.results?.bindings ?? []) {
    const fromRaw = b.from?.value ?? "";
    rawCountByFrom.set(fromRaw, (rawCountByFrom.get(fromRaw) ?? 0) + 1);
    const from = tailId(fromRaw, "Q");
    const neighbor = tailId(b.neighbor?.value ?? "", "Q");
    if (!from || !neighbor || from === neighbor) continue;
    rows.push({
      from,
      neighbor,
      prop: tailId(b.pd?.value ?? "", "P") ?? "P",
      dir: b.dir?.value === "in" ? "in" : "out",
    });
  }
  const truncated = [...rawCountByFrom.values()].some((c) => c >= PER_NODE_ROW_LIMIT);
  return { rows, truncated };
};

/** In-flight frontier-chunk fetches, keyed by the same joined string as the cache key, so concurrent identical requests share one WDQS round-trip. */
const frontierChunkInflight = new Map<string, Promise<{ rows: NeighborRow[]; truncated: boolean }>>();

/**
 * Cache-first + in-flight-dedupe + fetch for one frontier chunk (mirrors
 * `loadExpandRows` in expandBatch.ts): a cache hit or an in-flight duplicate
 * short-circuits before any network call, so overlapping bidirectional searches
 * -- or a plain repeat of the same search -- share one WDQS round-trip per
 * (id chunk, predicate set) instead of re-querying it every time.
 *
 * The truncation flag is parsed once and cached ALONGSIDE the rows rather than
 * recomputed from them on a cache hit: recomputing it needs the raw per-node
 * binding count, which the parsed `NeighborRow[]` doesn't retain. Caching the
 * whole `{ rows, truncated }` result means a cache hit reports truncation
 * exactly like the fresh fetch that produced it did.
 *
 * A failed or aborted fetch is never written to the cache (the write only runs
 * after `wdqsFetch` and parsing both succeed), so a retry always reaches the
 * network again instead of being poisoned by a rejected/partial result.
 */
export const loadFrontierChunk = (
  chunk: readonly string[],
  predicates: readonly string[],
  signal?: AbortSignal
): Promise<{ rows: NeighborRow[]; truncated: boolean }> => {
  const cacheKey = wikidataFrontierQueryKey(chunk, predicates);
  const cached = queryClient.getQueryData<{ rows: NeighborRow[]; truncated: boolean }>(cacheKey);
  if (cached) return Promise.resolve(cached);

  const dedupeKey = cacheKey.join("|");
  const existing = frontierChunkInflight.get(dedupeKey);
  if (existing) return existing;

  const promise = (async () => {
    const queryText = buildFrontierQuery(chunk, predicates);
    const url = wdk.sparqlQuery(queryText);
    const headers = wikimediaHeaders("application/sparql-results+json");
    const res = await wdqsFetch(url, { headers, signal });
    const data = (await res.json()) as {
      results?: { bindings?: Array<Record<string, { value?: string }>> };
    };
    const result = parseFrontierResponse(data);
    queryClient.setQueryData(cacheKey, result);
    return result;
  })().finally(() => frontierChunkInflight.delete(dedupeKey));

  frontierChunkInflight.set(dedupeKey, promise);
  return promise;
};

/** Wikidata's frontier for the path engine: chunked, cached SPARQL calls, rows in the engine's shape. */
const sparqlFrontier =
  (predicates: readonly string[], signal?: AbortSignal): PathFrontier =>
  async (frontier): Promise<FrontierExpansion> => {
    const chunks: string[][] = [];
    for (let i = 0; i < frontier.length; i += FRONTIER_CHUNK_SIZE) {
      chunks.push(frontier.slice(i, i + FRONTIER_CHUNK_SIZE));
    }

    const results = await Promise.all(
      chunks.map((chunk) => loadFrontierChunk(chunk, predicates, signal))
    );
    return {
      rows: results.flatMap((r) =>
        r.rows.map((row) => ({ from: row.from, neighbor: row.neighbor, relation: row.prop, direction: row.dir }))
      ),
      truncated: results.some((r) => r.truncated),
    };
  };

const deterministicJitter = (id: string, runOrdinal: number): number => {
  let hash = 2166136261 ^ runOrdinal;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) / 0xffffffff) * 0.06 - 0.03;
};

const rankRowsForSemanticBeam = async (
  rows: readonly FrontierRow[],
  opts: FindPathOptions
): Promise<FrontierRow[]> => {
  const intent = opts.intent?.trim();
  if (opts.semanticMode !== "beam" || !intent || rows.length < 2) {
    return [...rows];
  }

  const firstRowByNeighbor = new Map<string, FrontierRow>();
  const rowCountsByNeighbor = new Map<string, number>();
  for (const row of rows) {
    if (!firstRowByNeighbor.has(row.neighbor)) {
      firstRowByNeighbor.set(row.neighbor, row);
    }
    rowCountsByNeighbor.set(row.neighbor, (rowCountsByNeighbor.get(row.neighbor) ?? 0) + 1);
  }

  const candidates = [...firstRowByNeighbor.keys()];
  const previousNodes = new Set((opts.previousPathNodeSets ?? []).flat());
  const scoreSimilarity = opts.scoreSimilarity ?? scoreWikidataSimilarity;
  try {
    const similarities = await scoreSimilarity({
      query: intent,
      ids: candidates,
      lang: opts.lang ?? "all",
      signal: opts.signal,
    });
    const similarityById = new Map(
      similarities.map((score) => [score.id, score.similarityScore])
    );
    const counts = [...rowCountsByNeighbor.values()].sort((a, b) => a - b);
    const medianCount = counts[Math.floor(counts.length / 2)] ?? 1;
    const runOrdinal = opts.runOrdinal ?? 0;
    const beamWidth = Math.max(1, opts.beamWidth ?? opts.maxFrontier ?? 40);

    return [...firstRowByNeighbor.values()]
      .map((row) => {
        const intentSimilarity = similarityById.get(row.neighbor) ?? 0;
        const predicateBoost = SEMANTIC_PATH_PREDICATE_BOOSTS.has(row.relation) ? 0.05 : 0;
        const hubPenalty = HUB_QIDS.has(row.neighbor) ? 1 : 0;
        const rowCount = rowCountsByNeighbor.get(row.neighbor) ?? 1;
        const popularityPenalty = rowCount > medianCount * 2 ? 0.15 : 0;
        const priorAlternativePenalty = previousNodes.has(row.neighbor) ? 0.4 : 0;
        const score =
          intentSimilarity +
          predicateBoost -
          hubPenalty -
          popularityPenalty -
          priorAlternativePenalty +
          deterministicJitter(row.neighbor, runOrdinal);
        return { row, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, beamWidth)
      .map(({ row }) => row);
  } catch {
    return [...rows];
  }
};

/**
 * Bounded bidirectional search for a path between two Wikidata entities (or entity sets), on the
 * shared path engine (#261) with SPARQL as its frontier and the intent beam as its scorer.
 * The result is a SHORT path, not a guaranteed SHORTEST one: dropped frontier nodes are
 * never re-queued. Returns `found`, an honest `notFound` (fully explored, nothing truncated),
 * or `budgetExceeded` (a bound was hit first; a path may still exist). Aborts still throw.
 */
export const findWikidataPath = async (
  source: string | string[],
  target: string | string[],
  opts: FindPathOptions = {}
): Promise<PathSearchResult> => {
  const predicates = [
    ...new Set([...DEFAULT_PATH_PREDICATES, ...(opts.extraPredicates ?? [])]),
  ];
  const result = await findPath(
    Array.isArray(source) ? source : [source],
    Array.isArray(target) ? target : [target],
    sparqlFrontier(predicates, opts.signal),
    {
      maxHops: opts.maxHops ?? 6,
      maxFrontier: opts.maxFrontier ?? 40,
      timeBudgetMs: opts.timeBudgetMs ?? DEFAULT_PATH_TIME_BUDGET_MS,
      now,
      // The frontier query already leaves these out; named here so the engine holds the same rule.
      hubs: HUB_QIDS,
      scorer: (rows) => rankRowsForSemanticBeam(rows, opts),
      signal: opts.signal,
    }
  );
  if (result.outcome !== "found") return result;
  return {
    outcome: "found",
    path: {
      nodes: result.path.nodes,
      // Each step in its real Wikidata direction, whichever side found it.
      edges: result.path.steps.map((step) =>
        step.direction === "out"
          ? { subj: step.from, obj: step.to, prop: step.relation }
          : { subj: step.to, obj: step.from, prop: step.relation }
      ),
    },
  };
};
