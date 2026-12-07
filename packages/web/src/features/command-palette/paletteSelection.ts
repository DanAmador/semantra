/**
 * The palette's selection, keyed to a row ID rather than to a position in the list.
 *
 * The list changes shape underneath the user: the resolved remote-proposal row is
 * PREPENDED the moment it settles (see `assembleSuggestions`'s proposal-row prepend), so an
 * index-keyed selection silently slides one row down and the row the footer described a
 * moment ago is not the row Enter runs. Anchoring on the id makes both directions explicit:
 * a user who has navigated keeps the row they picked, and a user who has not gets the
 * default, which is whatever now leads the list.
 */
import { actsUnpicked, type CommandCandidate } from "@/entities/query/command/text";

/**
 * The row the user moved the highlight to, together with the input text that was on screen
 * when they moved. A different `resetKey` means the list is answering a different question,
 * so the anchor no longer applies and selection falls back to the default row.
 */
export interface PaletteSelectionAnchor {
  resetKey: string;
  id: string;
  /**
   * Whether the move was a deliberate pick. N2 (round 4): only the arrow keys pick. The
   * pointer passing over a row, and cmdk moving its own highlight, only follow: the highlight
   * moves, the row is not picked. (A click runs its row directly, so it needs no anchor.)
   */
  picked: boolean;
}

/** The anchor for a deliberate move to `index` (the arrow keys), or null when that position holds no row. */
export const paletteSelectionAnchor = (
  suggestions: readonly CommandCandidate[],
  index: number,
  resetKey: string
): PaletteSelectionAnchor | null => {
  const id = suggestions[index]?.id;
  return id === undefined ? null : { resetKey, id, picked: true };
};

export interface FollowedSelectionInput {
  /** The anchor in force before the move. */
  current: PaletteSelectionAnchor | null;
  suggestions: readonly CommandCandidate[];
  /** The row the highlight follows to. */
  index: number;
  /** The row the palette points at now (`resolvePaletteSelection`'s `index`). */
  activeIndex: number;
  resetKey: string;
}

/**
 * The anchor after a move the user did not deliberately make: the pointer passing over a row,
 * or cmdk moving its own highlight (N2, round 4). The highlight moves; the row is not picked,
 * so a guessed row there neither previews nor runs on a bare Enter.
 *
 * Following onto the row that is already highlighted moves nothing, so it changes nothing:
 * it does not turn the fallback row into a pick, and it does not drop a pick the user made
 * with the arrow keys.
 */
export const followedSelectionAnchor = ({
  current,
  suggestions,
  index,
  activeIndex,
  resetKey,
}: FollowedSelectionInput): PaletteSelectionAnchor | null => {
  if (index === activeIndex) return current;
  const id = suggestions[index]?.id;
  return id === undefined ? null : { resetKey, id, picked: false };
};

export interface PaletteSelectionInput {
  suggestions: readonly CommandCandidate[];
  /** Null until the user navigates; cleared implicitly when `resetKey` moves on. */
  anchor: PaletteSelectionAnchor | null;
  /** The input text the current list answers (the palette passes `query`). */
  resetKey: string;
  isRunnable: (candidate: CommandCandidate) => boolean;
}

/** The row the palette points at, and whether the user put it there. */
export interface PaletteSelection {
  index: number;
  /**
   * True when the user deliberately moved to this row with the arrow keys; false when it is
   * the default, or when the highlight only followed the pointer there (N2, round 4). A row
   * the parser only guessed at (`actsUnpicked` false) previews and runs on Enter only when
   * picked. A click runs its row directly.
   */
  picked: boolean;
}

/**
 * Which row the palette is pointing at. Derived from the list on every render rather than
 * stored, so there is no window in which a stale index outlives the list it indexed.
 *
 * An anchored row that has vanished (or stopped being runnable) falls back to the default
 * rather than stranding the selection on nothing. The default is the first runnable row that
 * may act unpicked (N1 round 3): a fuzzy guess is never the default. When there is no such row
 * the index falls back to the first row, still unpicked, so a fuzzy row there neither previews
 * nor runs on a bare Enter.
 */
export const resolvePaletteSelection = ({
  suggestions,
  anchor,
  resetKey,
  isRunnable,
}: PaletteSelectionInput): PaletteSelection => {
  if (anchor && anchor.resetKey === resetKey) {
    const index = suggestions.findIndex((suggestion) => suggestion.id === anchor.id);
    const anchored = suggestions[index];
    if (anchored && isRunnable(anchored)) return { index, picked: anchor.picked };
  }
  const first = suggestions.findIndex((row) => isRunnable(row) && actsUnpicked(row));
  return { index: first >= 0 ? first : 0, picked: false };
};

/** {@link resolvePaletteSelection}'s index alone. */
export const resolvePaletteSelectionIndex = (input: PaletteSelectionInput): number =>
  resolvePaletteSelection(input).index;

export interface PaletteValueAdoptionInput {
  suggestions: readonly CommandCandidate[];
  /** The row value cmdk just announced through `onValueChange`. */
  value: string;
  /** The row the palette currently points at (`activeSuggestion?.id`). */
  activeId: string;
  isRunnable: (candidate: CommandCandidate) => boolean;
}

/**
 * ONE comparison for "do these two strings name the same row", used by both the echo guard
 * and the row lookup below. Two different comparisons there is a bug by construction: the
 * guard would let through an announcement the lookup then resolves to the row we are already
 * on, minting an anchor out of an echo.
 *
 * cmdk 1.1.1 normalises the values it announces with `.trim()` only (its single
 * `toLowerCase()` lives in the filter scorer, which `shouldFilter={false}` never reaches), so
 * a case-sensitive compare happens to work today. Case-insensitive anyway, because our ids
 * are not all lower-case (`wikidata-search:Q5`) and this is exactly the kind of upstream
 * normalisation that changes quietly.
 */
const namesSameRow = (a: string, b: string): boolean =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Which index a cmdk-initiated value change should be adopted at, or `null` to ignore it.
 *
 * Two reasons to ignore one:
 *  - it merely echoes the row we already point at (adopting would mint an anchor out of
 *    nothing and freeze an arriving default action out of the list);
 *  - it names a row {@link resolvePaletteSelectionIndex} would reject as an anchor. Ignoring
 *    it does not change what the user sees — adopting produces the same `activeId`, since the
 *    resolver refuses that anchor too, and cmdk's `value`-prop effect is keyed on
 *    `props.value` alone — so this clause buys no repair of the highlight. What it buys is not
 *    storing an anchor the resolver rejects on every render: state that reads as "the user
 *    picked this row" while having no effect, and that would start having one the moment the
 *    row became runnable behind their back.
 *
 * Reachability is narrow either way: `SuggestionItem` passes `disabled` through to cmdk's
 * `Command.Item`, so cmdk skips disabled rows for pointer/click selection and its
 * `selectFirstItem` filters on `aria-disabled`. The clause is a guard on a path cmdk mostly
 * already closes, not the mechanism keeping the highlight honest.
 */
export const adoptedSelectionIndex = ({
  suggestions,
  value,
  activeId,
  isRunnable,
}: PaletteValueAdoptionInput): number | null => {
  if (namesSameRow(value, activeId)) return null;
  const index = suggestions.findIndex((suggestion) => namesSameRow(suggestion.id, value));
  const row = suggestions[index];
  return row && isRunnable(row) ? index : null;
};
