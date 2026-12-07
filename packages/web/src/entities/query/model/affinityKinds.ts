import { escapeRegExp } from "@/shared/lib/regex";

/**
 * The closed registry of affinity tags a connector may declare on a
 * {@link ConnectorDefinition.propertyVocabulary} entry (PG7), paired with the kind words
 * that NAME each tag.
 *
 * Both halves live here, in the connector domain, on purpose. The tag name and its meaning
 * are one fact: a connector author adding `organization` adds it here, next to the tags it
 * joins, and it works immediately — no edit in `features/command-palette`, which only reads
 * this registry and never defines what a connector's tag means. Declaring a tag that isn't
 * in here is a compile error (see {@link AffinityKind}), not a silently inert annotation.
 *
 * Deliberately small: these are the kind words this app's datasets and Wikidata
 * `instance of` labels actually produce, not a general-purpose noun taxonomy.
 */
export const AFFINITY_KIND_WORDS = {
  geo: ["volcano", "mountain", "river", "lake", "island", "country", "city", "region"],
  person: ["person", "human"],
  "creative-work": ["film", "movie", "book", "novel", "album"],
} as const satisfies Record<string, readonly string[]>;

/** The tag names a `propertyVocabulary` entry's `kinds` may contain. Closed by construction. */
export type AffinityKind = keyof typeof AFFINITY_KIND_WORDS;

const AFFINITY_KINDS = Object.keys(AFFINITY_KIND_WORDS) as readonly AffinityKind[];

/**
 * One whole-word alternation per tag, compiled once.
 *
 * WORD-BOUNDARY, not substring containment: `Facebook` is not a creative work because it
 * contains `book`, `Personal computer` is not a person because it contains `person`, and
 * `Notebook`/`Cookbook`/`Bookstore` are none of the three. `rankWikidataHits`'s scene-kind
 * tier can afford bare containment because it scores a long label+description against many
 * weak signals; here a short kind term is checked against a handful of nouns, where a stray
 * substring is decisive rather than one weak signal among many. Matches the boundary rule
 * `tripleSlotSuggestions`'s `matchesPropertyDraft` already uses.
 */
const AFFINITY_KIND_MATCHERS: ReadonlyMap<string, RegExp> = new Map(
  AFFINITY_KINDS.map((tag) => [
    tag as string,
    new RegExp(`\\b(?:${AFFINITY_KIND_WORDS[tag].map(escapeRegExp).join("|")})\\b`, "i"),
  ])
);

/**
 * Whether `term` (one kind word — a scene node's kind, or a subject's own label) names
 * something with `tag` affinity. An unregistered tag names nothing, which is unreachable
 * from typed connector code and only guards untyped callers.
 */
export const termNamesAffinityKind = (term: string, tag: string): boolean =>
  AFFINITY_KIND_MATCHERS.get(tag)?.test(term) ?? false;

/**
 * Whether `term` resolves to ANY affinity tag, i.e. whether it is usable as a ranking
 * signal at all. A term that names no tag can only ever produce an empty match set, so
 * callers treat it as "kind not determined" and fall through to their next tier rather than
 * letting it suppress one.
 */
export const termNamesAnyAffinityKind = (term: string): boolean => {
  for (const matcher of AFFINITY_KIND_MATCHERS.values()) {
    if (matcher.test(term)) return true;
  }
  return false;
};
