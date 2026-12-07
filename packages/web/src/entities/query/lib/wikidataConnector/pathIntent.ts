import type { SemanticPathMode } from "@/entities/query/lib/wikidataPathfinder";
import { normalizeForCompare } from "@/shared/lib/formatting";

const normalizePathIntent = (intent: string): string => normalizeForCompare(intent);

export const hashPathIntent = (intent: string): string => {
  const normalized = normalizePathIntent(intent);
  let hash = 2166136261;
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
};

/** `fetch path …`: the only phrase that asks Wikidata for a path (#238). */
const FETCH_PATH_RE = /^fetch\s+path:?\s+/i;

/**
 * The two ends (and an intent) of a `fetch path A to B [intent "…"]` phrase, or null. Plain
 * `path A to B`, `A to B` and `A --> B` are local grammar (a path on the Scene's graph, an arrow),
 * so they never reach Wikidata alone.
 */
export const parseWikidataPathSearchText = (
  search: string
): {
  leftTerm: string;
  rightTerm: string;
  semanticMode: SemanticPathMode;
  intent?: string;
} | null => {
  const trimmed = search.trim();
  if (!FETCH_PATH_RE.test(trimmed)) return null;
  let text = trimmed.replace(FETCH_PATH_RE, "");
  const intentMatch = text.match(/\s+(?:intent\s+)?"([^"]+)"\s*$/i);
  const intent = intentMatch?.[1]?.trim();
  if (intentMatch) {
    text = text.slice(0, intentMatch.index).trim();
  }

  const pathMatch = text.match(/^(.+?)\s+(?:to|-->)\s+(.+)$/i);
  if (!pathMatch) return null;
  const leftTerm = pathMatch[1]!.trim();
  const rightTerm = pathMatch[2]!.trim();
  if (!leftTerm || !rightTerm) return null;
  if (intent) {
    return { leftTerm, rightTerm, semanticMode: "beam", intent };
  }
  return { leftTerm, rightTerm, semanticMode: "strict" };
};
