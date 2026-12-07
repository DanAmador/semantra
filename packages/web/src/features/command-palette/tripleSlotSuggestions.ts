/** Slot-aware suggestion source for the verb-less triple grammar's inline dropdown: `tripleSlotAtCaret` says WHICH slot the caret is in, this module says WHAT to offer there. Pure/sync. */

import { orderPropertyRowsByAffinity } from "./predicateAffinity";

import type { CommandCandidate } from "@/entities/query/command/text/queryTextTypes";
import type { TripleSlotName } from "@/entities/query/command/text/tripleSlots";
import type { AffinityKind } from "@/entities/query/model/affinityKinds";
import { escapeRegExp } from "@/shared/lib/regex";

/** `"place of birth"` → `"place-of-birth"`, a stable, distinct id suffix per phrase. */
const slugPhrase = (phrase: string): string => phrase.trim().toLowerCase().replace(/\s+/g, "-");

/** Case-insensitive, word-boundary PREFIX match: qualifies a phrase when the draft prefixes any of its words (e.g. "plac" matches "place of birth"), never a bare substring. Empty draft matches every phrase. */
const matchesPropertyDraft = (phrase: string, draft: string): boolean => {
  const trimmed = draft.trim();
  if (trimmed.length === 0) return true;
  return new RegExp(`\\b${escapeRegExp(trimmed)}`, "i").test(phrase);
};

/** A property-phrase pick; carries the phrase in `label`/`program.sourceText` and no `commands`, since picking it prefills/commits a `property` pill rather than running anything. */
const propertyPhraseCandidate = (phrase: string): CommandCandidate => ({
  id: `triple-property-${slugPhrase(phrase)}`,
  label: phrase,
  // PG6: this string is what the footer shows for the selected row, so it is copy a
  // first-timer reads. It used to say "as the predicate" — engine vocabulary for someone
  // who has typed one word and pressed Enter.
  hint: `Connect by "${phrase}"`,
  group: "Structural",
  confidence: 0.9,
  program: { sourceText: phrase, statements: [] },
  commands: [],
  diagnostics: [],
  // "property" is a dedicated chip kind matching the inline property pill's rose hue.
  chips: [{ kind: "property", label: phrase }],
  disabled: false,
});

/** The always-available "leave this slot open" pick; prints as a bare `?` pill matching an "any" value. Id scoped to `slot` so rows never collide across slots. */
const openSlotCandidate = (slot: TripleSlotName): CommandCandidate => ({
  id: `triple-open-${slot}`,
  label: "? (leave open)",
  hint: "Leave this slot open, match any value",
  group: "Structural",
  confidence: 0.5,
  program: { sourceText: "?", statements: [] },
  commands: [],
  diagnostics: [],
  chips: [{ kind: "selector", label: "?" }],
  disabled: false,
});

export interface TripleSlotSuggestionsInput {
  /** Which slot the caret is in, from `tripleSlotAtCaret`. */
  slot: TripleSlotName;
  /** The draft word being typed in that slot, from `tripleSlotAtCaret`. */
  draft: string;
  /** Entity candidates for the subject/object slot, already fetched and filtered by `draft`; passed through untouched plus the open-slot pick (only when `hasTripleIntent`). Ignored for the predicate slot. */
  entityCandidates: readonly CommandCandidate[];
  /** Whether the input already shows triple intent (`hasPropertyPhraseText || computeHasCommittedPillBeforeCaret(...)`; the latter deliberately narrower than `tripleAttemptState`'s own caret-agnostic `hasCommittedPill` so a lone entity/kind pill matching the bare term being typed right now doesn't count). Gates the trailing `?` open-slot pick on the subject/object branch, so a plain entity search never shows insider "leave open" vocabulary before the user has started shaping a triple. */
  hasTripleIntent: boolean;
  /** The active connector's known property vocabulary (labels + aliases, sync/in-memory). Ignored for the subject/object slots. */
  propertyPhrases: readonly string[];
  /** Optional connector-blind phrase→property vocabulary. When supplied, alias phrases resolving to the same `propertyId` collapse into one row with the canonical label; omit to fall back to one row per surviving phrase. `kinds` (PG7) is this entry's optional affinity tags, used only for the ranking below. */
  propertyVocabulary?: readonly {
    phrase: string;
    propertyId: string;
    label: string;
    kinds?: readonly AffinityKind[];
  }[];
  /** PG7: the ranking signal (subject's own kind, else scene kinds, else empty — see `predicateAffinity.ts`), already resolved by the caller. Predicate-slot only; ignored for subject/object. An empty/absent set leaves row order exactly as registered (the no-annotation fallback). */
  affinityTerms?: ReadonlySet<string>;
}

/** Assembles dropdown candidates for whichever triple slot the caret sits in: subject/object pass `entityCandidates` through plus a trailing `?` row when `hasTripleIntent`, predicate filters `propertyPhrases` by `draft`. */
export const tripleSlotSuggestions = ({
  slot,
  draft,
  entityCandidates,
  propertyPhrases,
  propertyVocabulary,
  affinityTerms,
  hasTripleIntent,
}: TripleSlotSuggestionsInput): CommandCandidate[] => {
  if (slot === "predicate") {
    const matched = propertyPhrases.filter((phrase) => matchesPropertyDraft(phrase, draft));
    // phrase -> {propertyId, label, kinds} lookup built once per call.
    const vocabularyByPhrase = new Map<string, { propertyId: string; label: string; kinds?: readonly AffinityKind[] }>();
    for (const entry of propertyVocabulary ?? []) {
      vocabularyByPhrase.set(entry.phrase.trim().toLowerCase(), entry);
    }
    // Collapse every alias to its canonical property's one row, keyed on `propertyId` (or the raw phrase) rather than label text.
    const seenKeys = new Set<string>();
    // Defensive backstop: unique-by-id in case two canonical labels ever slug to the same id.
    // Applied BEFORE the affinity reorder below, so which of two colliding labels survives
    // stays a function of registration order alone and never of the ranking.
    const seenIds = new Set<string>();
    const rows: { candidate: CommandCandidate; kinds?: readonly AffinityKind[] }[] = [];
    for (const phrase of matched) {
      const entry = vocabularyByPhrase.get(phrase.trim().toLowerCase());
      const key = entry?.propertyId ?? phrase.trim().toLowerCase();
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      const candidate = propertyPhraseCandidate(entry?.label ?? phrase);
      if (seenIds.has(candidate.id)) continue;
      seenIds.add(candidate.id);
      rows.push({ candidate, ...(entry?.kinds ? { kinds: entry.kinds } : {}) });
    }
    // PG7: reorders by affinity, never adds/removes a row — same rows, new positions.
    return orderPropertyRowsByAffinity(rows, affinityTerms ?? new Set()).map((row) => row.candidate);
  }
  return hasTripleIntent ? [...entityCandidates, openSlotCandidate(slot)] : [...entityCandidates];
};
