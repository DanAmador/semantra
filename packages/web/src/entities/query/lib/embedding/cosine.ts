/**
 * Pure vector-similarity primitives, no React/zustand/I-O: the numeric core that
 * `entityVectorStore`/`queryScoreCache` consumers call once vectors are in hand.
 */

/**
 * Dot product of two equal-length `Float32Array`s. Embeddings are unit-norm
 * (‖v‖ = 1), so plain dot product IS cosine similarity here, no separate norm step.
 * Throws on length mismatch rather than silently truncating.
 */
export const dot = (a: Float32Array, b: Float32Array): number => {
  if (a.length !== b.length) {
    throw new Error(`dot: length mismatch (${a.length} vs ${b.length})`);
  }
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += a[i] * b[i];
  }
  return sum;
};

/**
 * Top-`k` most-similar candidates to `anchor` via `dot`. Single pass with bounded
 * insertion into a k-sized array, avoiding a full sort when the candidate set is
 * far larger than `k`. Results sorted descending; below-`minScore` candidates never occupy a slot.
 */
export const topKSimilar = (
  anchor: Float32Array,
  candidates: Iterable<[key: string, vec: Float32Array]>,
  k: number,
  minScore: number
): { key: string; score: number }[] => {
  if (k <= 0) return [];

  const results: { key: string; score: number }[] = [];

  for (const [key, vec] of candidates) {
    const score = dot(anchor, vec);
    if (score < minScore) continue;

    if (results.length < k) {
      // Still filling up: insertion-sort this candidate into place.
      let insertAt = results.length;
      while (insertAt > 0 && results[insertAt - 1].score < score) {
        insertAt--;
      }
      results.splice(insertAt, 0, { key, score });
      continue;
    }

    // Full: only insert if this candidate beats the current worst (last, since results stays sorted descending).
    const worst = results[results.length - 1];
    if (score <= worst.score) continue;

    let insertAt = results.length - 1;
    while (insertAt > 0 && results[insertAt - 1].score < score) {
      insertAt--;
    }
    results.splice(insertAt, 0, { key, score });
    results.pop(); // drop the new worst to stay at size k
  }

  return results;
};
