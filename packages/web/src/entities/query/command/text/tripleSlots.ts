/**
 * Pure slot detection for the verb-less triple grammar: the single source of truth
 * for "which slot is the caret in right now", shared by the palette and composer.
 * Framework/connector-free; callers pass their own property-phrase vocabulary.
 */

import { escapeRegExp } from "@/shared/lib/regex";

/**
 * Mirrors wikidataConnector's `findPropertyPivot` discipline (case-insensitive,
 * whole-word bounded, longest phrase wins), deliberately not imported so this module
 * stays connector-free; callers pass their own vocabulary via `propertyPhrases`.
 */
export const findTriplePropertyPivot = (
  text: string,
  propertyPhrases: readonly string[]
): { index: number; length: number } | undefined => {
  const longestFirst = [...propertyPhrases].sort((a, b) => b.length - a.length);
  for (const phrase of longestFirst) {
    const match = new RegExp(`\\b${escapeRegExp(phrase)}\\b`, "i").exec(text);
    if (match) return { index: match.index, length: match[0]!.length };
  }
  return undefined;
};

/** Which grammatical slot of a verb-less triple the caret currently sits in. */
export type TripleSlotName = "subject" | "predicate" | "object";

export interface CaretTripleSlot {
  slot: TripleSlotName;
  /** The trimmed word currently being typed in that slot (autocomplete draft). */
  draft: string;
  /** Exact `[start, end)` offsets of `draft` in the query string. */
  span: [number, number];
}

/**
 * Minimal duck-typed shape of a composer `Segment` (pill/gap list), declared
 * locally rather than imported so this entities-layer module stays UI-free; the
 * composer's actual `Segment[]` satisfies this structurally.
 */
export interface CommittedSegmentLike {
  kind: "pill" | "gap";
  range: [number, number];
  token?: { category: string };
}

/** Committed pills strictly before `caret`, in document order. Strict: a pill ending
 * flush at the caret is the word still being typed (caret-free segmentation pills it
 * early); counting it flips the slot to predicate with an empty draft and dumps the
 * whole vocabulary. A separator after the pill commits it (range[1] < caret). */
const pillsBefore = (
  segments: readonly CommittedSegmentLike[],
  caret: number
): CommittedSegmentLike[] =>
  segments.filter((seg) => seg.kind === "pill" && seg.range[1] < caret);

/** The bare word (draft) the caret sits in, never crossing `floor`; mirrors
 * composerSegments' `wordAt`, duplicated so this module doesn't import it. */
const wordSlot = (
  query: string,
  slot: TripleSlotName,
  caret: number,
  floor: number
): CaretTripleSlot => {
  let start = caret;
  while (start > floor) {
    const ch = query[start - 1]!;
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "(" || ch === ")") break;
    start -= 1;
  }
  return { slot, draft: query.slice(start, caret).trim(), span: [start, caret] };
};

/**
 * Which slot (subject/predicate/object) the caret is in for a verb-less triple, plus
 * the draft word being typed. Prefers a recognized property phrase in `query`; falls
 * back to committed pills left of the caret. Inert (`null`) when `propertyPhrases` is empty.
 */
export const tripleSlotAtCaret = (
  query: string,
  caret: number,
  propertyPhrases: readonly string[],
  committedSegments: readonly CommittedSegmentLike[]
): CaretTripleSlot | null => {
  if (!propertyPhrases || propertyPhrases.length === 0) return null;

  const pivot = findTriplePropertyPivot(query, propertyPhrases);
  if (pivot) {
    const pivotEnd = pivot.index + pivot.length;
    if (caret <= pivot.index) return wordSlot(query, "subject", caret, 0);
    if (caret <= pivotEnd) {
      return {
        slot: "predicate",
        draft: query.slice(pivot.index, pivotEnd).trim(),
        span: [pivot.index, pivotEnd],
      };
    }
    return wordSlot(query, "object", caret, pivotEnd);
  }

  const before = pillsBefore(committedSegments, caret);
  const lastPropertyPill = [...before].reverse().find((p) => p.token?.category === "property");
  if (lastPropertyPill) return wordSlot(query, "object", caret, lastPropertyPill.range[1]);

  const lastPill = before[before.length - 1];
  if (lastPill) return wordSlot(query, "predicate", caret, lastPill.range[1]);

  return wordSlot(query, "subject", caret, 0);
};
