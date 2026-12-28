import wdk from "wikibase-sdk/wikidata.org";

import { asString, buildPathInstanceQuery, readSparqlRows, wikimediaHeaders, type SparqlRow } from "./sparql";

import { sendRequest } from "@/shared/api/network";
import { getCached, putCached, WIKIDATA_IDENTITY_TTL_MS } from "@/shared/api/persistentCache";
import { queryClient } from "@/shared/api/queryClient";
import { wikidataInstanceLabelsQueryKey, wikidataLabelsQueryKey } from "@/shared/api/queryKeys";


/**
 * The `wikidata-identity` IDB store is keyed with a `label:` prefix for plain
 * labels (the only kind this module caches — see U-R2 boundary note on
 * `fetchInstanceLabelBatch` below for why P31 instance labels are NOT cached
 * here).
 */
const labelCacheKey = (qid: string): string => `label:${qid}`;

export const wikidataGraphId = (sourceId: string, entityId: string) =>
  `${sourceId}:${entityId}`;

export const parseWikidataEntityId = (value: unknown): string | null => {
  const text = asString(value)?.trim();
  if (!text) return null;
  const match = text.match(/(?:wikidata:|\/entity\/)?(Q\d+)$/i);
  return match?.[1]?.toUpperCase() ?? null;
};

/** An instance-of class a node was fetched with: Wikidata's own id (Q5) beside its name ("human"). */
export interface WikidataClass {
  /** Absent only when a caller has the type's name but not its id. */
  id?: string;
  label?: string;
}

/** The bare property id (P50) from a WDQS `?prop` value, which arrives as `.../entity/P50`. */
export const parseWikidataPropertyId = (value: unknown): string | null =>
  asString(value)?.trim().match(/(?:\/entity\/)?(P\d+)$/i)?.[1]?.toUpperCase() ?? null;

export const qidFromRow = (row: SparqlRow, key: string): string | null =>
  parseWikidataEntityId(row[key]);

/** Adds a class unless its id is already there (a multi-valued P31 fans out into several rows). */
export const addClass = (classes: WikidataClass[], next: WikidataClass): WikidataClass[] =>
  classes.some((c) => c.id !== undefined && c.id === next.id) ? classes : [...classes, next];

export const unique = (values: Array<string | undefined>): string[] =>
  Array.from(new Set(values.filter((value): value is string => Boolean(value))));

export type WikidataLabels = Record<string, { value?: string } | undefined>;

/**
 * Resolve a display label from a Wikidata entity's label map, falling back across
 * the ways Wikidata stores a name. Many modern items (e.g. Q5771800 "Claudia
 * Sheinbaum") have NO `en` label — the canonical name lives in the language-
 * agnostic `mul` label and/or the English Wikipedia sitelink title. Reading only
 * `labels.en` made those render as their bare QID.
 *
 * Order: en label → mul label → enwiki sitelink title → first en/mul alias.
 * The alias rung is the last resort for items that carry no proper label at all
 * but do list an alias (e.g. hover-time metadata enrichment, D17). Keeping the
 * whole ladder here means path/expand/seed callers and the hover fetch share ONE
 * resolution order. Returns `undefined` when nothing resolves so callers keep
 * their own id fallback.
 */
export const resolveEntityLabel = (
  labels: WikidataLabels | undefined,
  enwikiTitle?: string,
  aliases?: string[]
): string | undefined =>
  labels?.en?.value ??
  labels?.mul?.value ??
  enwikiTitle ??
  aliases?.find((alias) => alias.trim().length > 0)?.trim() ??
  undefined;

/**
 * Fetches + parses one batch's labels; the unit of work cached by fetchQuery.
 * Cross-session cache (IDB, `wikidata-identity`, 7d TTL) sits in front of the
 * network call, keyed per QID: any id already cached is served without
 * hitting the network at all, and only the still-missing ids go through
 * `wbgetentities`. Freshly-fetched labels are cached (parsed, never the raw
 * `Response`) fire-and-forget so this call doesn't block on the write.
 */
const fetchLabelBatch = async (batch: string[]): Promise<Array<[string, string]>> => {
  const entries: Array<[string, string]> = [];
  const uncached: string[] = [];

  for (const id of batch) {
    const cached = await getCached<string>("wikidata-identity", labelCacheKey(id));
    if (cached !== undefined) {
      entries.push([id, cached]);
    } else {
      uncached.push(id);
    }
  }

  if (uncached.length === 0) return entries;

  const url = wdk.getEntities({
    ids: uncached as never,
    languages: ["en", "mul"],
    props: ["labels"],
  });
  const headers = wikimediaHeaders("application/json");
  const res = await sendRequest(url, { headers });
  if (!res.ok) return entries; // labels are cosmetic — never fail the path on them
  const data = (await res.json()) as {
    entities?: Record<string, { labels?: WikidataLabels }>;
  };
  for (const [id, entity] of Object.entries(data.entities ?? {})) {
    // en → mul fallback: items like Q5771800 carry their name only in `mul`.
    const value = resolveEntityLabel(entity.labels);
    if (value) {
      entries.push([id, value]);
      void putCached("wikidata-identity", labelCacheKey(id), value, WIKIDATA_IDENTITY_TTL_MS);
    }
  }
  return entries;
};

/**
 * Best-effort English labels for a set of Q/P ids in one (batched) wbgetentities
 * call. Bidirectional BFS works on bare ids for speed; we only resolve labels for
 * the handful of nodes/properties on the *found* path. Missing labels fall back to
 * the id at render time, so a failed label fetch never fails the path.
 */
export const resolvePathLabels = async (
  ids: string[],
  signal?: AbortSignal
): Promise<Map<string, string>> => {
  const uniqueIds = [...new Set(ids)];
  const labels = new Map<string, string>();
  const batches: string[][] = [];
  for (let i = 0; i < uniqueIds.length; i += 50) {
    batches.push(uniqueIds.slice(i, i + 50));
  }
  // Batches slice a disjoint id range each, so they're independent — fire them
  // concurrently. The shared requestScheduler bounds WDQS; wbgetentities is REST
  // and tolerates the small fan-out. Ordering of the merge is irrelevant (each id
  // lives in exactly one batch).
  const batchResults = await Promise.all(
    batches.map((batch) =>
      queryClient.fetchQuery({
        queryKey: wikidataLabelsQueryKey(batch),
        queryFn: () => fetchLabelBatch(batch),
        staleTime: Infinity,
      })
    )
  );
  // fetchQuery has no external-signal support. Labels are cosmetic (per the
  // comment above) — resolved-then-discarded batches are harmless, so we only
  // bail before merging into the result if the caller has since aborted.
  if (signal?.aborted) return labels;
  for (const entries of batchResults) {
    for (const [id, value] of entries) labels.set(id, value);
  }
  return labels;
};

/**
 * Fetches + parses one batch's P31 instance labels; the unit of work cached
 * by fetchQuery. Network-only — per U-R2, SPARQL (WDQS) responses are NOT
 * persisted to the cross-session IDB cache, unlike `fetchLabelBatch`'s REST
 * `wbgetentities` lookups above.
 */
const fetchInstanceLabelBatch = async (batch: string[]): Promise<Array<[string, WikidataClass[]]>> => {
  const url = wdk.sparqlQuery(buildPathInstanceQuery(batch));
  const headers = wikimediaHeaders("application/sparql-results+json");
  const res = await sendRequest(url, { headers });
  if (!res.ok) return [];
  const rows = await readSparqlRows(res);
  const byQid = new Map<string, WikidataClass[]>();
  for (const row of rows) {
    const qid = qidFromRow(row, "item");
    const classId = qidFromRow(row, "itemInstance");
    const instanceLabel = asString(row.itemInstanceLabel);
    if (!qid || !classId) continue;
    byQid.set(qid, addClass(byQid.get(qid) ?? [], { id: classId, label: instanceLabel }));
  }
  return [...byQid.entries()];
};

/**
 * Best-effort P31 labels for the final path nodes only. Routed through
 * fetchQuery like `resolvePathLabels` — the SPARQL query is a pure function of
 * the sorted qid batch, so identical batches (e.g. re-running the same path)
 * dedup and cache exactly the same way label lookups do.
 */
export const resolvePathInstanceLabels = async (
  qids: string[],
  signal?: AbortSignal
): Promise<Map<string, WikidataClass[]>> => {
  const uniqueQids = [...new Set(qids)];
  const labelsByQid = new Map<string, WikidataClass[]>();
  const batches: string[][] = [];
  for (let i = 0; i < uniqueQids.length; i += 50) {
    batches.push(uniqueQids.slice(i, i + 50));
  }
  // Disjoint qid slices → independent batches; fire them concurrently. The WDQS
  // pacer (requestScheduler, cap 2) bounds the fan-out. Each qid lives in exactly
  // one batch, so union-merge order across batches is irrelevant.
  const batchResults = await Promise.all(
    batches.map((batch) =>
      queryClient.fetchQuery({
        queryKey: wikidataInstanceLabelsQueryKey(batch),
        queryFn: () => fetchInstanceLabelBatch(batch),
        staleTime: Infinity,
      })
    )
  );
  // Cosmetic data (see resolvePathLabels) — discard post-hoc on abort rather
  // than threading a signal fetchQuery can't accept.
  if (signal?.aborted) return labelsByQid;
  for (const entries of batchResults) {
    for (const [qid, classes] of entries) {
      labelsByQid.set(qid, classes.reduce(addClass, labelsByQid.get(qid) ?? []));
    }
  }
  return labelsByQid;
};
