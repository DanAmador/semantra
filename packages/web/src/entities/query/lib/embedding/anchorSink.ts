/**
 * Node-anchored similarity scoring: "similar to THIS node", scored 100% locally
 * against cached entity vectors via `ensureEntityVectors` (a no-op when warm).
 * Result shape matches `WikidataConnector.semanticSearch` for the same downstream path.
 */
import { topKSimilar } from "./cosine";

import { parseWikidataEntityId } from "@/entities/query/lib/wikidataConnector/identity";
import { ensureEntityVectors } from "@/entities/query/lib/wikidataVectorClient";


export interface AnchorSimilarityInput {
  /** The clicked node (or its QID) to score everything against. */
  anchorNodeId: string;
  /** In-scene candidate node ids (`<sourceId>:Q123`) to score. */
  candidateNodeIds: string[];
  lang?: string;
  signal?: AbortSignal;
}

export const scoreAnchorSimilarity = async ({
  anchorNodeId,
  candidateNodeIds,
  lang,
  signal,
}: AnchorSimilarityInput): Promise<{ matches: { nodeId: string; score: number }[] } | null> => {
  const anchorQid = parseWikidataEntityId(anchorNodeId);
  // No resolvable anchor entity: nothing to score, same as a scoreless semanticSearch result.
  if (!anchorQid) return null;

  // Map node ids → QID, keeping reverse links so a QID scored once fans back to every node carrying it.
  const nodeIdsByQid = new Map<string, string[]>();
  for (const nodeId of candidateNodeIds) {
    const qid = parseWikidataEntityId(nodeId);
    if (!qid) continue;
    const ids = nodeIdsByQid.get(qid) ?? [];
    ids.push(nodeId);
    nodeIdsByQid.set(qid, ids);
  }

  const ids = [anchorQid, ...nodeIdsByQid.keys()];
  const vectors = await ensureEntityVectors({
    ids,
    ...(lang ? { lang } : {}),
    ...(signal ? { signal } : {}),
  });

  const anchorVec = vectors.get(anchorQid);
  // Anchor vector unavailable (cold + backfill miss) → nothing to score against.
  if (!anchorVec) return { matches: [] };

  const candidates: [string, Float32Array][] = [];
  for (const qid of nodeIdsByQid.keys()) {
    const vec = vectors.get(qid);
    if (vec) candidates.push([qid, vec]);
  }

  // Raw cosine for every candidate, no local threshold; threshold01 is applied
  // downstream by mergeSemanticProjectMatches, same contract as the text-sink path.
  const ranked = topKSimilar(anchorVec, candidates, candidates.length, Number.NEGATIVE_INFINITY);

  const matches: { nodeId: string; score: number }[] = [];
  for (const { key: qid, score } of ranked) {
    for (const nodeId of nodeIdsByQid.get(qid) ?? []) {
      matches.push({ nodeId, score });
    }
  }
  return { matches };
};
