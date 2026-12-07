/**
 * Semantic, structural, and pipeline query results all register their resolved node
 * sets here, and their links when they have any; `byQueryResult(id)` folds over whichever
 * lifecycle produced them. `minScore` only constrains scored (semantic) results.
 */
/**
 * Per-query memo keyed on the upstream object reference, which zustand replaces only
 * when that query's result changes, so the memo invalidates per query without a global
 * version. Returned sets are read-only; callers copy before mutating.
 */
interface ResultMemoEntry {
  ref: unknown;
  minScore: number | undefined;
  set: Set<string>;
}
const resultMemo = new Map<string, ResultMemoEntry>();
const EMPTY_RESULT: ReadonlySet<string> = new Set<string>();

const memoized = (
  queryId: string,
  ref: unknown,
  minScore: number | undefined,
  build: () => Set<string>
): Set<string> => {
  const hit = resultMemo.get(queryId);
  if (hit && hit.ref === ref && hit.minScore === minScore) return hit.set;
  const set = build();
  resultMemo.set(queryId, { ref, minScore, set });
  return set;
};

import { queryResultRegistry } from "./queryResultRegistryStore";

import type { RawGraphPayload } from "@/entities/brain/model/graphologyBrain";

export const queryResultNodeIds = (
  queryId: string,
  minScore?: number
): Set<string> => {
  const registered = queryResultRegistry.get(queryId);
  if (registered) {
    // Generator (semantic) results: constrain by minScore if requested.
    if (registered.kind === "generator" && minScore !== undefined && registered.scoreByNodeId) {
      return memoized(queryId, registered.nodeIds, minScore, () => {
        const result = new Set<string>();
        for (const nodeId of registered.nodeIds) {
          const score = registered.scoreByNodeId?.get(nodeId) ?? 0;
          if (score >= minScore) result.add(nodeId);
        }
        return result;
      });
    }
    // Non-scored results are memoized automatically by reference identity.
    return registered.nodeIds as Set<string>;
  }

  return EMPTY_RESULT as Set<string>;
};

/** The links a query's result registered (#234); empty when it has none. Read-only. */
export const queryResultEdgeKeys = (queryId: string): ReadonlySet<string> =>
  queryResultRegistry.get(queryId)?.edgeKeys ?? EMPTY_RESULT;

/** The keys a fetched payload's links take in the brain (their ids), for a remote result's record. */
export const payloadEdgeKeys = (payloads: Iterable<RawGraphPayload>): Set<string> => {
  const keys = new Set<string>();
  for (const payload of payloads) {
    // A stored payload may come without links.
    for (const link of payload.links ?? []) {
      if (link.id !== undefined && link.id !== null) keys.add(String(link.id));
    }
  }
  return keys;
};

/** A record's `edgeKeys` field, left out when there are none, so a node-only record stays as it was. */
export const withEdgeKeys = (edgeKeys: ReadonlySet<string>): { edgeKeys?: ReadonlySet<string> } =>
  edgeKeys.size > 0 ? { edgeKeys } : {};
