/**
 * Strict, full-string validators for bare Wikidata ids. These test that a string
 * IS exactly a Q/P id — distinct from `identity.ts`'s `parseWikidataEntityId`,
 * which is a prefix-tolerant *extractor* (it pulls a `Q123` out of a
 * `.../entity/Q123` IRI). Keep the two shapes separate.
 */

/** True for a bare Wikidata entity id (`Q123`). */
export const isQid = (value: string): boolean => /^Q\d+$/.test(value);

/** True for a bare Wikidata property id (`P123`). */
export const isPid = (value: string): boolean => /^P\d+$/.test(value);

/** True for a bare Wikidata entity OR property id (`Q123` / `P123`). */
export const isWikidataId = (value: string): boolean => /^[QP]\d+$/.test(value);
