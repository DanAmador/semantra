import wdk from "wikibase-sdk/wikidata.org";


import { qidFromRow } from "./identity";
import {
  buildBatchExpandQuery,
  DEFAULT_LIMIT,
  MAX_EXPAND_BATCH,
  readSparqlRows,
  type ExpandDirection,
  type SparqlRow,
} from "./sparql";
import { wdqsFetch } from "./wdqsFetch";

import { queryClient } from "@/shared/api/queryClient";
import { wikidataExpandQueryKey } from "@/shared/api/queryKeys";
import { setTimeout } from "@/shared/lib/timers";

/**
 * Request-coalescing loader for one-hop neighbour rows — the "bin queries to
 * requests" lever. Every expand queued within the same microtask that shares a
 * (limit, direction) shape is folded into ONE `VALUES ?item {…}` WDQS query, so
 * expanding N nodes together costs one round-trip instead of N. Layered:
 *
 *   cache-first (per entity/limit/direction) → in-flight dedupe → batch flush.
 *
 * Kept out of the connector so the batching stays a pure network concern; the
 * connector still executes one NamedQuery per node (materialization, provenance,
 * `isExpanded`) unchanged.
 */

interface PendingRequest {
  entityId: string;
  resolve: (rows: SparqlRow[]) => void;
  reject: (error: unknown) => void;
}

/** Pending requests grouped by the query shape that can share one WDQS call. */
const pendingByShape = new Map<string, PendingRequest[]>();
let flushScheduled = false;
const inflight = new Map<string, Promise<SparqlRow[]>>();

const shapeKey = (limit: number, direction: ExpandDirection) => `${limit}:${direction}`;

const groupRowsByItem = (rows: SparqlRow[]): Map<string, SparqlRow[]> => {
  const byItem = new Map<string, SparqlRow[]>();
  for (const row of rows) {
    const itemQid = qidFromRow(row, "item");
    if (!itemQid) continue;
    const list = byItem.get(itemQid);
    if (list) list.push(row);
    else byItem.set(itemQid, [row]);
  }
  return byItem;
};

/**
 * Keep rows for only the first `limit` distinct neighbour QIDs (row order). The
 * batched query caps rows globally, so per-item fairness — the guarantee the
 * single-node query's sub-SELECT `LIMIT` gave — is re-applied here per item.
 */
const capDistinctNeighbors = (rows: SparqlRow[], limit: number): SparqlRow[] => {
  const kept = new Set<string>();
  const out: SparqlRow[] = [];
  for (const row of rows) {
    const neighborQid = qidFromRow(row, "neighbor");
    if (!neighborQid) continue;
    if (!kept.has(neighborQid)) {
      if (kept.size >= limit) continue;
      kept.add(neighborQid);
    }
    out.push(row);
  }
  return out;
};

const runChunk = async (
  chunk: string[],
  limit: number,
  direction: ExpandDirection
): Promise<Map<string, SparqlRow[]>> => {
  const url = wdk.sparqlQuery(buildBatchExpandQuery(chunk, limit, direction));
  const response = await wdqsFetch(url, {
    headers: { Accept: "application/sparql-results+json" },
  });
  return groupRowsByItem(await readSparqlRows(response));
};

const flush = () => {
  flushScheduled = false;
  const shapes = new Map(pendingByShape);
  pendingByShape.clear();

  for (const [key, requests] of shapes) {
    const [limitStr, direction] = key.split(":") as [string, ExpandDirection];
    const limit = Number(limitStr);
    const uniqueIds = [...new Set(requests.map((r) => r.entityId))];

    void (async () => {
      for (let i = 0; i < uniqueIds.length; i += MAX_EXPAND_BATCH) {
        const chunk = uniqueIds.slice(i, i + MAX_EXPAND_BATCH);
        const chunkSet = new Set(chunk);
        const targets = requests.filter((r) => chunkSet.has(r.entityId));
        try {
          const byItem = await runChunk(chunk, limit, direction);
          for (const req of targets) {
            const rows = capDistinctNeighbors(byItem.get(req.entityId) ?? [], limit);
            queryClient.setQueryData(
              wikidataExpandQueryKey(req.entityId, limit, direction),
              rows
            );
            req.resolve(rows);
          }
        } catch (error) {
          for (const req of targets) req.reject(error);
        }
      }
    })();
  }
};

export const loadExpandRows = (
  entityId: string,
  limit: number = DEFAULT_LIMIT,
  direction: ExpandDirection = "both"
): Promise<SparqlRow[]> => {
  const cacheKey = wikidataExpandQueryKey(entityId, limit, direction);
  const cached = queryClient.getQueryData<SparqlRow[]>(cacheKey);
  if (cached) return Promise.resolve(cached);

  const dedupeKey = cacheKey.join("|");
  const existing = inflight.get(dedupeKey);
  if (existing) return existing;

  const promise = new Promise<SparqlRow[]>((resolve, reject) => {
    const key = shapeKey(limit, direction);
    const list = pendingByShape.get(key);
    if (list) list.push({ entityId, resolve, reject });
    else pendingByShape.set(key, [{ entityId, resolve, reject }]);
    if (!flushScheduled) {
      flushScheduled = true;
      // A macrotask (not microtask) window: expands fired from one user action
      // reach this loader across `runNamedQuery`'s intermediate awaits, so a
      // 0ms timer reliably bins them all before flushing. Negligible latency for
      // a solo expand.
      setTimeout(flush, 0);
    }
  }).finally(() => inflight.delete(dedupeKey));

  inflight.set(dedupeKey, promise);
  return promise;
};
