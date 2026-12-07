import type { ResolvedEntity } from "@/entities/query/model/remoteQuery";
import { escapeRegExp } from "@/shared/lib/regex";

/**
 * The `Label (Id)` entity-ref notation — the printed form of a resolved reference.
 * `splitEntityRef` recognizes shape only; confirming the id is a real connector id
 * is the parser's job (see parseRemoteQuery).
 */
export interface EntityRef { label: string; id: string }

export const printEntityRef = (entity: { id: string; label: string }): string =>
  entity.id ? `${entity.label} (${entity.id})` : entity.label;

/** Trailing `(id)` group only; requires a non-empty label part; ids have no spaces/parens. */
const ENTITY_REF_RE = /^(.+\S)\s+\(([^()\s]+)\)$/;

export const splitEntityRef = (text: string): EntityRef | null => {
  const match = ENTITY_REF_RE.exec(text.trim());
  return match ? { label: match[1]!, id: match[2]! } : null;
};

/** A leading goal verb: the phrase is a command, not a bare reference to one thing. */
const VERB_PREFIX_RE = /^(find|fetch|path)\b/i;

export const hasVerbPrefix = (text: string): boolean => VERB_PREFIX_RE.test(text);

/** A leading verb the remote grammar reads: `find …`, `fetch path …`. Plain `path` is local (#238). */
const REMOTE_VERB_PREFIX_RE = /^(find|fetch)\b/i;

export const hasRemoteVerbPrefix = (text: string): boolean => REMOTE_VERB_PREFIX_RE.test(text);

/** Whether the connector's property vocabulary already appears in `text` — the triple pivot. */
export const hasPropertyPhrase = (text: string, propertyPhrases?: readonly string[]): boolean =>
  Boolean(propertyPhrases?.some((phrase) => new RegExp(`\\b${escapeRegExp(phrase)}\\b`, "i").test(text)));

/**
 * A phrase SHAPED like a bare entity ref (the whole trimmed phrase is `Label (Id)`), no
 * leading verb, no property phrase yet. Excludes text with a property phrase already present so a
 * completed/in-progress triple is never misread as a bare entity.
 *
 * SHAPE ONLY, like `splitEntityRef` above: this says the text is written as a ref, never that
 * the parenthetical is a real connector id. Callers that act on the id (the palette's
 * synthesised default-action row) must confirm it separately.
 */
export const isBareEntityRef = (text: string, propertyPhrases?: readonly string[]): boolean =>
  !hasVerbPrefix(text) && splitEntityRef(text) !== null && !hasPropertyPhrase(text, propertyPhrases);

/**
 * Resolves `text` to a single entity: confirmed ref → exact label → first hit, never
 * invented. A printed `Label (Id)` ref pins that exact id if confirmed; otherwise falls
 * back to resolving the whole text as a label. `fetchHits` is injected so callers can thread their own AbortSignal.
 */
export const resolveEntityFromFetcher = async (
  fetchHits: (query: string) => Promise<ResolvedEntity[]>,
  text: string,
): Promise<ResolvedEntity | undefined> => {
  const ref = splitEntityRef(text);
  if (ref) {
    const hits = await fetchHits(ref.id);
    const exact = hits.find((hit) => hit.id === ref.id);
    if (exact) return exact;
  }
  const hits = await fetchHits(text);
  const lower = text.trim().toLowerCase();
  return hits.find((hit) => hit.label.toLowerCase() === lower) ?? hits[0];
};
