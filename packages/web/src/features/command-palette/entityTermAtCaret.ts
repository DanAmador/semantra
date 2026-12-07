import { splitEntityRef } from "@/entities/query/command/text/entityRef";
import { isCommandShaped } from "@/entities/query/command/text/structuralVerbs";
import {
  findTriplePropertyPivot,
  tripleSlotAtCaret,
  type CaretTripleSlot,
  type CommittedSegmentLike,
} from "@/entities/query/command/text/tripleSlots";

/** The resolvable entity term the caret sits on and its exact span in `query`, or null on structural text. Single source of truth for entity search and disambiguation replacement. */
export interface EntityTerm { text: string; start: number; end: number }

/** Exported so the palette can gate its own verb-less-triple detection with the same rule this file's triple branch uses; `tripleSlotAtCaret` has no notion of verbs itself. */
const VERB_PREFIX_RE = /^\s*(?:[A-Za-z][\w-]*:\s*)?(?:fetch\s+path:?|find|fetch|seed|path|search|load|import|open|ask)\b\s*/i;

/** Trailing structural tails that are never part of an entity term. */
const TRAILING_TAIL_RE = /\s+(?:depth\s+\d+|limit\s+\d+|intent\s+".*")\s*$/i;

const spanOf = (_query: string, inner: string, offset: number): EntityTerm | null => {
  const t = inner.trim();
  if (!t) return null;
  const start = offset + inner.indexOf(t);
  return { text: t, start, end: start + t.length };
};

/** A `spanOf` result, except the `?` wildcard reads as "no entity term" (null). */
const slotSpanOf = (query: string, inner: string, offset: number): EntityTerm | null => {
  const span = spanOf(query, inner, offset);
  return span && span.text !== "?" ? span : null;
};

/** Which comma-free segment of `parts` (split on `sep`) contains the caret. */
const segmentAtCaret = (
  clause: string,
  clauseStart: number,
  caret: number,
  sep: RegExp
): { text: string; start: number } | null => {
  let cursor = 0;
  for (const piece of clause.split(sep)) {
    const pieceStart = clauseStart + cursor;
    const pieceEnd = pieceStart + piece.length;
    if (caret >= pieceStart && caret <= pieceEnd) return { text: piece, start: pieceStart };
    cursor += piece.length;
    // advance cursor past the separator that split() consumed
    const rest = clause.slice(cursor);
    const m = rest.match(sep);
    if (m) cursor += (m.index ?? 0) + m[0].length;
  }
  return null;
};

export const entityTermAtCaret = (
  query: string,
  caret: number,
  options?: { propertyPhrases?: readonly string[] }
): EntityTerm | null => {
  const verb = query.match(VERB_PREFIX_RE);
  if (!verb) {
    // TRIPLE: `<subject> <property phrase> <object>`, no leading verb, a known property phrase splits subject/object. Inert unless the caller opted in with phrases.
    const phrases = options?.propertyPhrases;
    if (phrases && phrases.length > 0) {
      const pivot = findTriplePropertyPivot(query, phrases);
      if (pivot) {
        const pivotEnd = pivot.index + pivot.length;
        if (caret <= pivot.index) return slotSpanOf(query, query.slice(0, pivot.index), 0);
        if (caret <= pivotEnd) return null; // caret inside the property phrase
        return slotSpanOf(query, query.slice(pivotEnd), pivotEnd);
      }
    }
    return null;
  }
  const bodyStart = verb[0].length;
  if (caret < bodyStart) return null;
  const body = query.slice(bodyStart);

  const whereIdx = body.toLowerCase().indexOf(" where ");
  const toIdx = /^\s*(?:fetch\s+)?path:?\b/i.test(query) ? body.toLowerCase().indexOf(" to ") : -1;

  // MATCH: `<type> where <prop>:<val> and <prop>:<val> [limit N]`
  if (whereIdx !== -1) {
    const whereClauseStart = bodyStart + whereIdx + " where ".length;
    if (caret <= bodyStart + whereIdx) {
      return spanOf(query, body.slice(0, whereIdx), bodyStart); // the type
    }
    if (caret <= whereClauseStart) return null; // caret inside "where"
    let whereClause = query.slice(whereClauseStart);
    const limit = whereClause.match(/\s+limit\s+\d+\s*$/i);
    if (limit && caret > whereClauseStart + whereClause.length - limit[0].length) return null;
    if (limit) whereClause = whereClause.slice(0, whereClause.length - limit[0].length);
    const filter = segmentAtCaret(whereClause, whereClauseStart, caret, /\s+and\s+/i);
    if (!filter) return null;
    const colon = filter.text.indexOf(":");
    if (colon === -1) return null;
    const valueOffset = filter.start + colon + 1;
    if (caret < valueOffset) return null; // caret on the property side
    return spanOf(query, filter.text.slice(colon + 1), valueOffset);
  }

  // PATH: `<a> [and <b>] to <c> [and <d>]`
  if (toIdx !== -1) {
    const side =
      caret <= bodyStart + toIdx
        ? { text: body.slice(0, toIdx), start: bodyStart }
        : { text: query.slice(bodyStart + toIdx + " to ".length), start: bodyStart + toIdx + " to ".length };
    const endpoint = segmentAtCaret(side.text, side.start, caret, /\s+and\s+/i);
    return endpoint ? spanOf(query, endpoint.text, endpoint.start) : null;
  }

  // LOOKUP: the whole body, minus a trailing depth/limit tail.
  const tail = body.match(TRAILING_TAIL_RE);
  const bodyBody = tail ? body.slice(0, body.length - tail[0].length) : body;
  if (tail && caret > bodyStart + bodyBody.length) return null;
  return spanOf(query, bodyBody, bodyStart);
};

/**
 * The verb-less-triple ATTEMPT gate: one pure derivation of the shared signals
 * (`isVerbLessQuery`, `hasPropertyPhraseText`, `hasCommittedPill`, `tripleSlot`) that both the
 * render-time suggestion list and `disambiguateEntity`'s commit-time read start from. This does
 * NOT make the two reads identical: the render-time `?` open-slot gate narrows this object's
 * `hasCommittedPill` further via the caret-scoped `computeHasCommittedPillBeforeCaret` (PG2, in
 * CommandPalette.tsx), while `disambiguateEntity`'s commit-time branch reads the broader,
 * caret-agnostic `hasCommittedPill` on this object directly. The two signals are allowed to
 * differ by design — see CommandPalette.tsx's commit-time branch for why that's safe today.
 */
export interface TripleAttemptState {
  isVerbLessQuery: boolean;
  hasPropertyPhraseText: boolean;
  hasCommittedPill: boolean;
  /** Defensive backstop for the predicate-leak class (root cause fixed 2026-07-24 — flush-at-caret pills no longer count as committed in `pillsBefore`): an independent "caret at/past object slot" signal read off committed pills, kept separate so it wins over `tripleSlot.slot` if they ever disagree. */
  hasCommittedPropertyPill: boolean;
  tripleSlot: CaretTripleSlot | null;
}

/** `query` with every committed `Label (Id)` pill blanked out (same length, so offsets hold). */
const maskPinnedRefs = (
  query: string,
  committedSegments: readonly CommittedSegmentLike[]
): string => {
  let masked = query;
  for (const segment of committedSegments) {
    if (segment.kind !== "pill") continue;
    const [start, end] = segment.range;
    if (!splitEntityRef(query.slice(start, end))) continue;
    masked = masked.slice(0, start) + " ".repeat(end - start) + masked.slice(end);
  }
  return masked;
};

export const tripleAttemptState = (
  query: string,
  caret: number,
  committedSegments: readonly CommittedSegmentLike[],
  propertyPhrases: readonly string[] | undefined
): TripleAttemptState => {
  const isVerbLessQuery = !VERB_PREFIX_RE.test(query);
  const hasPropertyPhraseText =
    isVerbLessQuery && propertyPhrases && propertyPhrases.length > 0
      ? findTriplePropertyPivot(query, propertyPhrases) !== undefined
      : false;
  const hasCommittedPill = committedSegments.some((seg) => seg.kind === "pill");
  const hasCommittedPropertyPill = committedSegments.some(
    (seg) => seg.kind === "pill" && seg.token?.category === "property"
  );
  // A command the grammar knows (`highlight all [type = code]`, `hide human`, `detach X`,
  // `@q1 …`) is never a triple attempt. The composer pills its leading verb, and that
  // committed pill used to open a slot whose (empty) list replaced the parser's runnable row
  // with "No matches" (lane D finding 1). Judged on what the user TYPED: a pinned
  // `Label (Id)` ref is masked out first, so a subject whose own name reads like grammar
  // ("Hide and Seek (Q…)", "Match Point (Q…)") keeps its connection slot (review I2).
  const tripleSlot =
    isVerbLessQuery &&
    !isCommandShaped(maskPinnedRefs(query, committedSegments)) &&
    (hasPropertyPhraseText || hasCommittedPill)
      ? tripleSlotAtCaret(query, caret, propertyPhrases ?? [], committedSegments)
      : null;
  return {
    isVerbLessQuery,
    hasPropertyPhraseText,
    hasCommittedPill,
    hasCommittedPropertyPill,
    tripleSlot,
  };
};

/**
 * PG2 fix: narrower than `hasCommittedPill`. `hasCommittedPill` is deliberately
 * caret-agnostic — ANY recognized pill counts, even the very term the user is
 * currently typing, because `committedSegments` itself is computed caret-free
 * (see `useComposerParseState`'s "caret-free view" comment) so a bare word that
 * merely matches a known node kind or a resolved id pills instantly, before the
 * user has typed anything past it. That breadth is correct for
 * `tripleSlotAtCaret`'s own predicate/object fallback, but wrong for deciding
 * "does this input already show triple intent": a single committed entity pill
 * with nothing typed after it (the bare search term itself, e.g. typing
 * "volcano" when "volcano" happens to be a known kind) is NOT triple intent. A
 * pill the caret has since moved past — i.e. `range[1] < caret` — IS, since
 * that only happens once further input follows it.
 */
export const computeHasCommittedPillBeforeCaret = (
  committedSegments: readonly CommittedSegmentLike[],
  caret: number
): boolean => committedSegments.some((seg) => seg.kind === "pill" && seg.range[1] < caret);
