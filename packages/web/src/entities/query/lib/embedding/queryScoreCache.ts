/**
 * Per-(query, entity) exact similarity score cache over `persistentCache`'s
 * "embedding-scores" IDB store. Distinct from `entityVectorStore`: this caches
 * the scalar score for one query against one entity, not the entity's vector itself.
 */

import { embeddingCacheKey, getCachedMany, putCachedMany } from "@/shared/api/persistentCache";

/** Scores are considered stale after 30 days. */
export const EMBEDDING_SCORE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Per-query prefix for score cache keys: `${model}|${lang}|${embeddingCacheKey(model,
 * queryText)}`. `lang` is included directly since `embeddingCacheKey` never sees it;
 * otherwise an English-vs-French run of the same query would collide on the same keys.
 */
export const scoreKeyPrefix = async (
  model: string,
  lang: string,
  queryText: string
): Promise<string> => `${model}|${lang}|${await embeddingCacheKey(model, queryText)}`;

/**
 * Read cached scores for `qids` under a query's `prefix` (from `scoreKeyPrefix`).
 * Only qids that were actually found (cache hit, unexpired) appear in the result.
 */
export const getScores = async (
  prefix: string,
  qids: string[]
): Promise<Map<string, number>> => {
  if (qids.length === 0) return new Map();

  const fullKeys = qids.map((qid) => `${prefix}|${qid}`);
  const values = await getCachedMany<number>("embedding-scores", fullKeys);

  const scores = new Map<string, number>();
  values.forEach((score, i) => {
    if (score !== undefined) scores.set(qids[i], score);
  });
  return scores;
};

/**
 * Write scores for `entries` (`[qid, score]` pairs) under a query's
 * `prefix`, with the shared `EMBEDDING_SCORE_TTL_MS` (30 days).
 */
export const putScores = async (
  prefix: string,
  entries: [qid: string, score: number][]
): Promise<void> => {
  if (entries.length === 0) return;

  const fullEntries: [string, number][] = entries.map(([qid, score]) => [`${prefix}|${qid}`, score]);
  await putCachedMany<number>("embedding-scores", fullEntries, EMBEDDING_SCORE_TTL_MS);
};
