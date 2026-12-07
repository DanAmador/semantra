/**
 * How a search scores a vault's vectors: the pure half of the Scene's `scoreByMeaning`, which the CLI
 * calls too, so `semantra search` and Similar agree up to the notes each side holds.
 */

import { bm25, type TermIndex } from "./lexical";

/**
 * How many standard deviations above the Dataset's mean similarity a node must be to score 1.
 * A node's vector is a mean of passages, so every node sits near the corpus's centre and raw
 * cosines bunch up (0.3 to 0.8 for any search). Scored by how far above the Dataset's own mean a
 * node is instead, the sinks' default threshold (0.35, `DEFAULT_SINK_THRESHOLD01`) keeps a node
 * 1.5 deviations up: about the top 7%.
 */
export const FULL_SCORE_DEVIATIONS = 1.5 / 0.35;

/** The cosine of two vectors of length 1, which is their dot product. */
export const cosine = (a: Float32Array, b: Float32Array): number => {
  let dot = 0;
  for (let index = 0; index < a.length; index += 1) dot += a[index]! * b[index]!;
  return dot;
};

export interface Scored {
  id: string;
  /** 0 to 1: deviations above the mean cosine over every vector, over `FULL_SCORE_DEVIATIONS`. Clamps, so it ties. */
  score: number;
  cosine: number;
}

/**
 * Scores the vectors against a query, 0 to 1: the cosine of the query's vector and each one, as
 * deviations above the mean cosine over every vector given. `ids` limits what is returned to those
 * (the nodes in the Scene); an id with no vector gets no score. Sorted by cosine before the limit is
 * applied, because the score clamps at 0 and 1 and many would tie.
 */
export const scoreVectors = (
  query: Float32Array,
  vectors: ReadonlyMap<string, Float32Array>,
  options: { ids?: Iterable<string>; limit: number },
): Scored[] => {
  const cosines = new Map<string, number>();
  let sum = 0;
  let squares = 0;
  for (const [id, vector] of vectors) {
    const dot = cosine(vector, query);
    cosines.set(id, dot);
    sum += dot;
    squares += dot * dot;
  }
  const mean = sum / (cosines.size || 1);
  const deviation = Math.sqrt(Math.max(0, squares / (cosines.size || 1) - mean * mean)) || 1;
  const scored: Scored[] = [];
  for (const id of options.ids ?? cosines.keys()) {
    const dot = cosines.get(id);
    if (dot === undefined) continue;
    const score = (dot - mean) / deviation / FULL_SCORE_DEVIATIONS;
    scored.push({ id, score: Math.min(1, Math.max(0, score)), cosine: dot });
  }
  scored.sort((a, b) => b.cosine - a.cosine);
  return scored.slice(0, options.limit);
};

/** Reciprocal rank fusion's constant: a rank r adds 1 / (RRF_K + r). Ticket 052 measured 20 to 100 alike. */
export const RRF_K = 60;

/** Deviations above the mean of `values` over every id, over `FULL_SCORE_DEVIATIONS`, clamped to 0 to 1: `scoreVectors`'s normalisation. */
const deviationScores = (values: ReadonlyMap<string, number>): Map<string, number> => {
  let sum = 0;
  let squares = 0;
  for (const value of values.values()) {
    sum += value;
    squares += value * value;
  }
  const mean = sum / (values.size || 1);
  const deviation = Math.sqrt(Math.max(0, squares / (values.size || 1) - mean * mean)) || 1;
  const scores = new Map<string, number>();
  for (const [id, value] of values) scores.set(id, Math.min(1, Math.max(0, (value - mean) / deviation / FULL_SCORE_DEVIATIONS)));
  return scores;
};

/**
 * A typed search, 0 to 1: the cosine's rank fused with the BM25 rank of the query's words (ticket 054), the one
 * ranking `semantra search` and the Scene's Similar share. With no term index it is `scoreVectors`, so a Dataset
 * whose texts are not at hand (a Corpus file, a Scene opened where its vault was never read) ranks as before.
 *
 * Every vector is ranked by cosine, and every id with a vector and a BM25 score above 0 by BM25 (ties by id, in
 * character-code order); the fused value is 1 / (RRF_K + each rank). `score` is that value as deviations above its
 * mean over every vector, as the cosine was, so a sink's threshold keeps its meaning; `cosine` stays the cosine.
 * The whole set is ranked before `ids` and `limit` apply, so a Scene showing part of the vault ranks it as the whole.
 */
export const scoreSearch = (
  query: Float32Array,
  text: string,
  vectors: ReadonlyMap<string, Float32Array>,
  terms: TermIndex | null,
  options: { ids?: Iterable<string>; limit: number },
): Scored[] => {
  if (!terms) return scoreVectors(query, vectors, options);
  const cosines = new Map<string, number>();
  for (const [id, vector] of vectors) cosines.set(id, cosine(vector, query));
  // Stable, so equal cosines keep the map's order, as `scoreVectors` sorts.
  const byCosine = [...cosines.keys()].sort((a, b) => cosines.get(b)! - cosines.get(a)!);
  const cosineRank = new Map(byCosine.map((id, index) => [id, index + 1]));
  const lexical = [...bm25(terms, text)]
    .filter(([id]) => cosines.has(id))
    .sort(([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0));
  const fused = new Map<string, number>();
  for (const id of byCosine) fused.set(id, 1 / (RRF_K + cosineRank.get(id)!));
  lexical.forEach(([id], index) => fused.set(id, fused.get(id)! + 1 / (RRF_K + index + 1)));
  const scores = deviationScores(fused);
  const wanted = options.ids ? new Set(options.ids) : null;
  return byCosine
    .filter((id) => !wanted || wanted.has(id))
    .sort((a, b) => fused.get(b)! - fused.get(a)! || cosineRank.get(a)! - cosineRank.get(b)!)
    .slice(0, options.limit)
    .map((id) => ({ id, score: scores.get(id)!, cosine: cosines.get(id)! }));
};

/** The passage of a note closest to the query, by index in `passagesOf` order. `null` for a note with no passage vector. */
export const bestPassage = (query: Float32Array, passages: readonly Float32Array[]): { index: number; cosine: number } | null => {
  let best: { index: number; cosine: number } | null = null;
  passages.forEach((vector, index) => {
    const dot = cosine(vector, query);
    if (best === null || dot > best.cosine) best = { index, cosine: dot };
  });
  return best;
};
