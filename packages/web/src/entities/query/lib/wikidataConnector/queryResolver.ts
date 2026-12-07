import { searchWikidataResolvedEntities } from "./search";

import { resolveEntityFromFetcher } from "@/entities/query/command/text/entityRef";
import type { AffinityKind } from "@/entities/query/model/affinityKinds";
import type { TripleResolution, TripleSlot } from "@/entities/query/model/connector";
import type {
  MatchPredicate,
  MatchTermResolution,
  NumericMatchOp,
  ResolvedEntity,
  ResolvedProperty,
  UnresolvedTerm,
} from "@/entities/query/model/remoteQuery";
import { escapeRegExp } from "@/shared/lib/regex";


interface WikidataMatchFilter {
  propertyId: string;
  label: string;
  aliases: readonly string[];
  /** Optional affinity tags; see `entities/query/model/affinityKinds.ts` for the registry. */
  kinds?: readonly AffinityKind[];
}

// `kinds` (PG7): affinity tags (registered in `entities/query/model/affinityKinds.ts`)
// feeding the palette's predicate-ranking heuristic. Per-entry reasoning, kept here rather
// than in a doc, since this is where a reader asks the question:
//   P19  place of birth   -> person         only people (and fictional characters) are born.
//   P106 occupation       -> person         this vocabulary's values are job/profession words.
//   P17  country          -> UNTAGGED       genuinely cross-kind: Wikidata puts P17 on places,
//                                           organizations, and works alike. Tagging it `geo` to
//                                           win the volcano example would be reasoning from the
//                                           desired outcome; a general-purpose property falls
//                                           back to registration order, which is the honest
//                                           answer. A geo-only property (e.g. P625 coordinate
//                                           location) would be the one to tag, if added.
//   P57  director         -> creative-work  only films/shows/etc. have directors.
//   P577 publication date -> creative-work  works are published; a person's birth date is P569,
//                                           a different property not in this vocabulary.
const WIKIDATA_MATCH_FILTERS: Record<string, WikidataMatchFilter> = {
  birthplace: { propertyId: "P19", label: "place of birth", aliases: ["born in", "birth place", "birthplace"], kinds: ["person"] },
  occupation: { propertyId: "P106", label: "occupation", aliases: ["occupation", "job"], kinds: ["person"] },
  country: { propertyId: "P17", label: "country", aliases: ["country", "in country"] },
  director: { propertyId: "P57", label: "director", aliases: ["director", "directed by"], kinds: ["creative-work"] },
  year: { propertyId: "P577", label: "publication date", aliases: ["year", "after", "before"], kinds: ["creative-work"] },
};

export interface WikidataMatchTerms {
  type: string;
  filters: ReadonlyArray<{ field: string; value: string; op?: NumericMatchOp }>;
  signal?: AbortSignal;
}

/** Prefer a confirmed `Label (Id)` ref; else exact label; else first hit; never invent one. */
const resolveEntity = (text: string): Promise<ResolvedEntity | undefined> =>
  resolveEntityFromFetcher(searchWikidataResolvedEntities, text);

/**
 * Accepts the canonical label as well as the aliases. The printer emits
 * `property.label` ("place of birth"), which is not itself an alias of every
 * entry — without this the canonical text of a match plan would fail to parse
 * back into the plan that produced it.
 *
 * Exported (CK3) so `WIKIDATA_PROPERTY_VOCABULARY` below can dedupe the
 * palette's predicate-slot dropdown rows by the property they actually
 * resolve to — "place of birth"/"birth place"/"birthplace" are three
 * aliases of the SAME P19. T8b (§E2): the palette itself no longer imports
 * this function directly — it reads `ConnectorDefinition.propertyVocabulary`
 * (see `tripleSlotSuggestions.ts`'s `propertyVocabulary` input) — but this
 * stays exported for `WIKIDATA_PROPERTY_VOCABULARY`'s own use below.
 */
// Shared by `resolveProperty` (below) and `WIKIDATA_PROPERTY_VOCABULARY` (PG7), so the
// two never drift into different phrase->filter lookups.
const findMatchFilter = (text: string) => {
  const lower = text.trim().toLowerCase();
  return Object.values(WIKIDATA_MATCH_FILTERS).find(
    (filter) => filter.label.toLowerCase() === lower || filter.aliases.some((alias) => alias === lower)
  );
};

export const resolveProperty = (text: string): ResolvedProperty | undefined => {
  const item = findMatchFilter(text);
  return item ? { id: item.propertyId, label: item.label } : undefined;
};

export const resolveWikidataMatchTerms = async (terms: WikidataMatchTerms): Promise<MatchTermResolution> => {
  const unresolved: MatchTermResolution["unresolved"] = [];
  const type = await resolveEntity(terms.type);
  if (!type) unresolved.push({ role: "type", text: terms.type });
  const predicates: MatchPredicate[] = [];
  for (const filter of terms.filters) {
    const property = resolveProperty(filter.field);
    if (!property) { unresolved.push({ role: "property", text: filter.field }); continue; }
    if (property.id === "P577") {
      const value = Number(filter.value);
      if (Number.isFinite(value)) predicates.push({ kind: "number", property, op: filter.op ?? "=", value });
      else unresolved.push({ role: "entity", text: filter.value });
      continue;
    }
    const value = await resolveEntity(filter.value);
    if (!value) unresolved.push({ role: "entity", text: filter.value });
    else predicates.push({ kind: "entity", property, value });
  }
  return { ...(type ? { type } : {}), predicates, unresolved };
};

/**
 * Every phrase the pivot recognizes — labels + aliases, longest-first.
 * Exported for the palette's pure caret heuristic.
 *
 * CK2 (console hard-gate breach — 18 duplicate-key warnings live-observed):
 * several `WIKIDATA_MATCH_FILTERS` entries repeat their own label inside
 * `aliases` (occupation, country, director each list their label a second
 * time as an alias) — flattened naively that put the SAME phrase string into
 * this array twice, so `tripleSlotSuggestions` minted two
 * `triple-property-<slug>` React rows sharing one id. Deduped
 * case-insensitively (keeping the first-seen casing) before the length sort,
 * so the vocabulary carries each phrase exactly once.
 */
export const WIKIDATA_PROPERTY_PHRASES: readonly string[] = Array.from(
  new Map(
    Object.values(WIKIDATA_MATCH_FILTERS)
      .flatMap((filter) => [filter.label, ...filter.aliases])
      .map((phrase) => [phrase.trim().toLowerCase(), phrase] as const)
  ).values()
).sort((a, b) => b.length - a.length);

/**
 * T8b (§E2) — the connector-blind vocabulary the registry exposes as
 * `ConnectorDefinition.propertyVocabulary`. One entry per phrase in
 * {@link WIKIDATA_PROPERTY_PHRASES} (so the CK2 dedup that array already did
 * carries over here), each resolved to the property it names via
 * {@link findMatchFilter} — the same lookup {@link resolveProperty} (which
 * `resolveWikidataMatchTerms` uses) is built on. This is what lets
 * `CommandPalette.tsx`/`tripleSlotSuggestions.ts` dedup predicate rows by
 * `propertyId`, and rank them by `kinds` (PG7), without importing this
 * module directly.
 */
export const WIKIDATA_PROPERTY_VOCABULARY: readonly {
  phrase: string;
  propertyId: string;
  label: string;
  kinds?: readonly AffinityKind[];
}[] = WIKIDATA_PROPERTY_PHRASES.flatMap((phrase) => {
  const item = findMatchFilter(phrase);
  if (!item) return [];
  // Spread only when tagged, so an untagged filter yields an entry with no `kinds` key at
  // all rather than one holding `undefined`.
  return [{ phrase, propertyId: item.propertyId, label: item.label, ...(item.kinds ? { kinds: item.kinds } : {}) }];
});


/**
 * Step 1 of the pinned slot rule: the longest known property phrase present in
 * `text`, case-insensitive and whole-word bounded. `WIKIDATA_PROPERTY_PHRASES`
 * is already sorted longest-first, so the first phrase that matches anywhere in
 * the text IS the longest one present — no separate ranking pass is needed.
 */
const findPropertyPivot = (text: string): { index: number; length: number; phrase: string } | undefined => {
  for (const phrase of WIKIDATA_PROPERTY_PHRASES) {
    const match = new RegExp(`\\b${escapeRegExp(phrase)}\\b`, "i").exec(text);
    if (match) return { index: match.index, length: match[0]!.length, phrase };
  }
  return undefined;
};

/** `>1990`, `<=1990`, bare `1990`, … — v1-optional per the brief, trivial to support. */
const NUMERIC_LITERAL_RE = /^(>=|<=|>|<)?\s*(\d+(?:\.\d+)?)$/;

/** Step 2: the object slot (text after the pivot). */
const resolveObjectSlot = async (
  text: string,
  unresolved: UnresolvedTerm[]
): Promise<TripleSlot | undefined> => {
  const trimmed = text.trim();
  if (trimmed === "?") return { kind: "any" };
  const numeric = NUMERIC_LITERAL_RE.exec(trimmed);
  if (numeric) {
    const [, op, value] = numeric;
    return { kind: "literal", value: value!, ...(op ? { op: op as NumericMatchOp } : {}) };
  }
  const entity = await resolveEntity(trimmed);
  if (!entity) { unresolved.push({ role: "entity", text: trimmed }); return undefined; }
  return { kind: "entity", entity };
};

/**
 * Step 3: the subject slot (text before the pivot). `objectOpen` is the other
 * slot's state, which is exactly what decides how a bare-word subject reads —
 * an ENTITY when the object is the `?` wildcard (the subject must be bound to
 * anchor the query), or the only runnable reading otherwise: a TYPE.
 */
const resolveSubjectSlot = async (
  text: string,
  objectOpen: boolean,
  unresolved: UnresolvedTerm[]
): Promise<TripleSlot | undefined> => {
  const trimmed = text.trim();
  if (trimmed === "?") return { kind: "any" };
  const entity = await resolveEntity(trimmed);
  if (!entity) {
    unresolved.push({ role: objectOpen ? "entity" : "type", text: trimmed });
    return undefined;
  }
  return objectOpen ? { kind: "entity", entity } : { kind: "type", entity };
};

/**
 * Resolve a verb-less triple by pivoting on the bounded Wikidata property
 * vocabulary (`WIKIDATA_MATCH_FILTERS`), then resolving subject/object per the
 * pinned structural type-first rule (steps 1-4, owner-ratified — see
 * {@link TripleResolution}). Pure data resolution: no React, no side effects.
 */
export const resolveWikidataTripleTerms = async (
  input: { text: string; signal?: AbortSignal }
): Promise<TripleResolution> => {
  const pivot = findPropertyPivot(input.text);
  if (!pivot) return { unresolved: [] };
  const property = resolveProperty(pivot.phrase);
  if (!property) return { unresolved: [] };

  const subjectText = input.text.slice(0, pivot.index);
  const objectText = input.text.slice(pivot.index + pivot.length);
  // Empty subject or object side (nothing before/after the pivot) is not a
  // well-formed triple — no openSlot, per step 1.
  if (subjectText.trim() === "" || objectText.trim() === "") {
    return { property, unresolved: [] };
  }

  const unresolved: UnresolvedTerm[] = [];
  const object = await resolveObjectSlot(objectText, unresolved);
  const objectOpen = objectText.trim() === "?";
  const subject = await resolveSubjectSlot(subjectText, objectOpen, unresolved);

  // Step 4: both slots open (`? P ?`) rejects outright, before the
  // subject-open / object-open branches below get a chance to fire.
  let openSlot: TripleResolution["openSlot"];
  if (subject?.kind === "any" && object?.kind === "any") {
    openSlot = undefined;
  } else if (subject?.kind === "any" || subject?.kind === "type") {
    openSlot = "subject";
  } else if (object?.kind === "any" && subject?.kind === "entity") {
    openSlot = "object";
  }

  return { subject, property, object, openSlot, unresolved };
};
