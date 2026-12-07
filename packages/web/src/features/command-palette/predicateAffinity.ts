/**
 * PG7: ranks the predicate slot's property rows by how well they fit the committed
 * subject, instead of by whatever order a connector happened to register them in.
 * Additive, presentation-only — never changes which phrases {@link tripleSlotSuggestions}
 * offers, only their order.
 *
 * This module owns the RANKING, never the meaning of a connector's tags: which tags exist
 * and which kind words name them live with the tags themselves, in
 * `entities/query/model/affinityKinds.ts`, so a connector author can register a tag
 * without editing anything under `features/`.
 */

import { splitEntityRef } from "@/entities/query/command/text/entityRef";
import type { CommandEntity } from "@/entities/query/command/text/queryTextTypes";
import {
  termNamesAffinityKind,
  termNamesAnyAffinityKind,
  type AffinityKind,
} from "@/entities/query/model/affinityKinds";

/** Whether a `propertyVocabulary` entry's affinity `kinds` names any term in `terms`. */
export const kindsMatchAnyTerm = (
  kinds: readonly AffinityKind[] | undefined,
  terms: ReadonlySet<string>
): boolean => {
  if (!kinds || kinds.length === 0 || terms.size === 0) return false;
  for (const term of terms) {
    if (kinds.some((tag) => termNamesAffinityKind(term, tag))) return true;
  }
  return false;
};

/**
 * The scene's own kind for a committed subject, when that subject is already a node on
 * screen. This is a TRUE signal — `CommandEntity.type` is the graph node's `type`
 * attribute, which for Wikidata is the entity's first "instance of" label — as opposed to
 * inferring a kind from how the subject happens to be spelled.
 *
 * Joined on the ref's id when it matches a scene node id outright, else on the label.
 * The label join is the load-bearing one in practice: scene node ids are connector-minted
 * and namespaced (Wikidata's are `sourceId:QID`), while a committed pill prints the bare
 * connector id, and this module is deliberately connector-blind — it will not guess a
 * connector's id scheme. Two scene nodes sharing a label would resolve to the first;
 * acceptable for a presentation-only reorder.
 */
const sceneNodeKind = (
  sceneEntities: readonly CommandEntity[] | undefined,
  refId: string | undefined,
  label: string
): string | undefined => {
  if (!sceneEntities?.length) return undefined;
  const lowerLabel = label.toLowerCase();
  const node =
    (refId ? sceneEntities.find((entity) => entity.id === refId) : undefined) ??
    sceneEntities.find((entity) => entity.label.toLowerCase() === lowerLabel);
  return node?.type ?? undefined;
};

/**
 * A life span in parentheses, the way Wikidata-style descriptions date a person:
 * "(1815–1852)", "(born 1948)", "(b. 1942)", "(551–479 BC)", "(c. 1450 – c. 1500)".
 * Only a fallback, and never over a head noun that names a thing (see below).
 */
const YEAR = String.raw`(?:c\.\s*)?\d{1,4}(?:\s*(?:BC|BCE|AD|CE))?`;
const LIFE_SPAN_RE = new RegExp(
  String.raw`\((?:(?:born|died|b\.|d\.)\s*${YEAR}|${YEAR}\s*[–-]\s*${YEAR})\)`,
  "i"
);

/**
 * Occupation and role nouns that make a description's head a person ("American film
 * actress", "Japanese film director"). A reorder hint only, so the list is small and common;
 * the `-ist` / `-ian` suffix rule below catches most of the rest (novelist, physicist,
 * mathematician, politician).
 */
const PERSON_HEAD_NOUNS = new Set([
  "actor", "actress", "director", "writer", "author", "poet", "painter", "sculptor",
  "singer", "songwriter", "rapper", "composer", "conductor", "dancer", "comedian",
  "philosopher", "engineer", "inventor", "entrepreneur", "businessman", "businesswoman",
  "architect", "lawyer", "judge", "diplomat", "officer", "general", "soldier", "king",
  "queen", "emperor", "empress", "president", "footballer", "player", "athlete",
  "photographer", "producer", "screenwriter", "playwright", "translator", "teacher",
  "professor", "priest", "bishop", "pope", "saint", "explorer", "astronaut", "nurse",
  "physician", "surgeon", "prince", "princess", "chef", "model", "designer", "monarch",
]);

/** Head nouns that name a work, a group or an event: never a person, whatever dates follow. */
const THING_HEAD_NOUNS = new Set([
  "series", "show", "season", "episode", "war", "battle", "album", "song", "single",
  "film", "movie", "book", "novel", "game", "dynasty", "era", "period", "event",
  "festival", "tournament", "championship", "league", "programme", "program", "magazine",
  "newspaper", "organization", "organisation", "company", "band", "group", "team", "club",
  "building", "church", "painting", "sculpture", "ship", "treaty", "conflict", "empire",
]);

const isPersonHeadNoun = (word: string): boolean =>
  PERSON_HEAD_NOUNS.has(word) || (word.length > 5 && /(?:ist|ian)$/.test(word));

/**
 * The description's head noun: its last word before the first qualifier (`by`, `in`, `of`,
 * `from`, `for`, `(`, `,`, `;`) and after dropping trailing past participles ("1982 film
 * directed by …" → "film"). A hyphenated head reads by its last part ("singer-songwriter" →
 * "songwriter"). Reading the HEAD, not any word, is what keeps "film actress" a person.
 */
const headNoun = (description: string): string | undefined => {
  const phrase = description.split(/\s+(?:by|in|of|from|for|at|on)\s+|[(,;]/i, 1)[0] ?? "";
  const words = phrase.trim().toLowerCase().split(/\s+/).filter(Boolean);
  while (words.length > 1 && /ed$/.test(words[words.length - 1]!)) words.pop();
  const last = words[words.length - 1];
  return last?.split("-").pop();
};

/**
 * The kind a resolved entity's description implies (#76, review I3), best signal first:
 *   1. the head noun names an affinity kind word ("1982 film" → `film`);
 *   2. the head noun is an occupation or role ("Japanese film director" → `person`);
 *   3. a life span dates it (`person`), unless the head noun names a thing ("American
 *      television drama series (2008–2013)" is not a person).
 * Descriptions come from the connector's own resolve (the palette learns them when an entity
 * is pinned), read through the same whole-word vocabulary every other tier uses.
 */
const descriptionKindTerm = (description: string | undefined): string | undefined => {
  const text = description?.trim();
  if (!text) return undefined;
  const head = headNoun(text);
  if (head && termNamesAnyAffinityKind(head)) return head;
  if (head && isPersonHeadNoun(head)) return "person";
  if (head && THING_HEAD_NOUNS.has(head)) return undefined;
  return LIFE_SPAN_RE.test(text) ? "person" : undefined;
};

/**
 * The committed subject's kind term for the predicate slot, best signal first:
 *
 *  1. the scene's own kind for that subject, when it is already a node in the scene and
 *     that kind names an affinity tag;
 *  2. the subject's resolved description (#76), for an entity pinned from search that is
 *     not on screen yet: a mathematician pinned from ⌘K used to be offered director and
 *     publication date first, because neither the scene nor the label knew what he was;
 *  3. otherwise the scene kind as-is, or the plain label text left of the property pivot
 *     (`predicateSpanStart`, the predicate `CaretTripleSlot`'s own `span[0]`), unwrapped from
 *     a `Label (Id)` ref (`"volcano (Q8072)"` -> `"volcano"`) or used bare when the subject
 *     is still a type word. That last one is a guess from spelling, and
 *     {@link predicateAffinityTerms} only accepts it when it resolves to a registered tag.
 *
 * `undefined` when the subject side is empty (a property phrase with nothing before it).
 */
export const committedSubjectKindTerm = (
  query: string,
  predicateSpanStart: number,
  sceneEntities?: readonly CommandEntity[],
  /** Resolved entity descriptions by connector id, as the palette learned them. */
  descriptions?: ReadonlyMap<string, string>
): string | undefined => {
  const subjectText = query.slice(0, predicateSpanStart).trim();
  if (!subjectText) return undefined;
  const ref = splitEntityRef(subjectText);
  const label = ref?.label ?? subjectText;
  const sceneKind = sceneNodeKind(sceneEntities, ref?.id, label);
  if (sceneKind && termNamesAnyAffinityKind(sceneKind)) return sceneKind;
  const described = descriptionKindTerm(ref ? descriptions?.get(ref.id) : undefined);
  return described ?? sceneKind ?? label;
};

/**
 * The ranking signal, in priority order (PG7 card): the committed subject's own kind when
 * KNOWN, else the scene's node kinds (the same signal `rankWikidataHits` uses), else an
 * empty set — which makes {@link orderPropertyRowsByAffinity} a no-op, the
 * registration-order fallback.
 *
 * `sceneKinds` is PASSED IN, not read off `useOntologySchemaStore`. The palette already
 * threads that exact data through as `queryContext.knownKinds` (`useQueryContext` builds
 * it as `Array.from(nodeTags)`), and reaching around the parameter list for a second copy
 * put an ambient store read inside `assembleSuggestions`, which is documented pure and is
 * memoized on a dep list that does not name the store. That only stayed fresh by accident,
 * via `queryContext`'s identity changing with `nodeTags`.
 *
 * "Known" means the term resolves to a registered affinity tag, NOT merely that some
 * subject text exists. Those are different conditions, and conflating them made the whole
 * ranking inert for real subjects: `Ada Lovelace (Q7259)`, `Mount Fuji (Q39231)` and
 * `Krakatoa (Q43447)` all produce a non-empty term that matches no tag, so treating text
 * as knowledge both failed to rank AND suppressed the scene-kinds tier below it. A term
 * that names no tag can only ever produce an empty match set, so it is exactly as
 * informative as no term at all — and falls through.
 */
export const predicateAffinityTerms = (
  subjectKindTerm: string | undefined,
  sceneKinds: readonly string[]
): ReadonlySet<string> => {
  const trimmed = subjectKindTerm?.trim();
  if (trimmed && termNamesAnyAffinityKind(trimmed)) return new Set([trimmed.toLowerCase()]);
  return new Set(sceneKinds.map((kind) => kind.toLowerCase()));
};

/**
 * Stable three-way partition (#76), each tier in its existing relative order:
 *   1. rows whose `kinds` match `affinityTerms` (place of birth, for a person);
 *   2. untagged rows, which fit any kind (`country`);
 *   3. rows tagged for ANOTHER kind (director, for a person), dropped to the bottom. They
 *      used to sit above the untagged rows, so a mathematician's third suggestion was
 *      "publication date".
 * `filter` passes rather than a comparator, so order within a tier is structural rather
 * than by convention. An empty `affinityTerms` set (unknown subject, no scene kinds, or a
 * connector with no `kinds` annotations at all) returns `rows` unchanged: the
 * registration-order fallback. Never removes a row: typing a phrase must still find it.
 */
export const orderPropertyRowsByAffinity = <T extends { kinds?: readonly AffinityKind[] }>(
  rows: readonly T[],
  affinityTerms: ReadonlySet<string>
): T[] => {
  if (affinityTerms.size === 0) return [...rows];
  const matches = (row: T) => kindsMatchAnyTerm(row.kinds, affinityTerms);
  const untagged = (row: T) => !row.kinds || row.kinds.length === 0;
  return [
    ...rows.filter(matches),
    ...rows.filter((row) => !matches(row) && untagged(row)),
    ...rows.filter((row) => !matches(row) && !untagged(row)),
  ];
};
