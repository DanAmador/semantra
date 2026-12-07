/**
 * How a parsed row's source was read off the text, and so whether the row may act on its own.
 *
 * The rule (palette review N1, round 3): a plain name the user typed must never silently drive
 * an effect. The resolver stamps every parsed source with one of these, the row carries it as
 * `CommandCandidate.resolution`, and every surface that could act without the user picking the
 * row reads that one field through {@link actsUnpicked}: ranking (`orderSuggestions`), the
 * default selection (`paletteSelection`), the bare Enter (`handlePaletteKeyDown`) and the
 * preview (`usePalettePreview`). None of them adds a heuristic of its own.
 *
 * - `explicit`: the grammar spelled it out. `kind:X`, `entity:X`, a `[...]` predicate, an
 *   `@handle`, `has:X`, a committed `Label (Id)` pill, or a remainder that is exactly a
 *   selector word (all, everything, selected, selection).
 * - `exact`: the whole remainder after the verb is a kind (any case, singular or plural) or a
 *   scene entity's label or id.
 * - `typo`: a kind the whole remainder is a near-typo of, inside the kind edit-ratio floor.
 *   Kinds only, never entities or selectors.
 * - `fuzzy`: anything else. Entity fuzzy hits, partial kind-visibility hits, a selector word
 *   buried in other words, multi-word partials. Listed, but it acts only once picked.
 */
export type SourceResolution = "explicit" | "exact" | "typo" | "fuzzy";

const STRENGTH: Record<SourceResolution, number> = {
  explicit: 3,
  exact: 2,
  typo: 1,
  fuzzy: 0,
};

/** The weakest of several resolutions: a row is only as sure as its least sure operand. */
export const weakestResolution = (
  first: SourceResolution,
  ...rest: readonly SourceResolution[]
): SourceResolution =>
  rest.reduce<SourceResolution>(
    (weakest, next) => (STRENGTH[next] < STRENGTH[weakest] ? next : weakest),
    first
  );

/**
 * Whether a row may act without the user picking it: lead the list, be the default row,
 * preview, or run on a bare Enter. Rows the parser did not resolve from a name (entity search
 * hits, templates, structural and connector rows) carry no resolution and are unaffected.
 */
export const actsUnpicked = (candidate: { resolution?: SourceResolution }): boolean =>
  candidate.resolution !== "fuzzy";
