import { describe, expect, it } from "vitest";

import { computeHasCommittedPillBeforeCaret, tripleAttemptState } from "./entityTermAtCaret";

import type { CommittedSegmentLike } from "@/entities/query/command/text/tripleSlots";
import { segment } from "@/features/scene/query-explorer/composer/composerSegments";

const PHRASES = ["place of birth", "occupation"] as const;

const pill = (range: [number, number], category = "entity"): CommittedSegmentLike => ({
  kind: "pill",
  range,
  token: { category },
});

// "Ada Lovelace place of birth Berlin"
//  0          12            27      34   (pivot "place of birth" at [13, 27))
const TRIPLE = "Ada Lovelace place of birth Berlin";

describe("tripleAttemptState (gate truth table)", () => {
  it("is inert for a verb-led query even when a property phrase is present", () => {
    // The exact case the gate exists to protect: `find … place of birth …` is a
    // real `find`-verb match phrase, not the triple grammar.
    const s = tripleAttemptState("find human place of birth Berlin", 32, [], PHRASES);
    expect(s.isVerbLessQuery).toBe(false);
    expect(s.hasPropertyPhraseText).toBe(false);
    expect(s.tripleSlot).toBeNull();
  });

  it("does NOT treat plain bare verb-less text as a triple attempt", () => {
    const s = tripleAttemptState("Ada Lovelace", "Ada Lovelace".length, [], PHRASES);
    expect(s.isVerbLessQuery).toBe(true);
    expect(s.hasPropertyPhraseText).toBe(false);
    expect(s.hasCommittedPill).toBe(false);
    expect(s.hasCommittedPropertyPill).toBe(false);
    expect(s.tripleSlot).toBeNull();
  });

  it("opens the gate when a property phrase is present, resolving subject vs object by caret", () => {
    const object = tripleAttemptState(TRIPLE, TRIPLE.length, [], PHRASES);
    expect(object.isVerbLessQuery).toBe(true);
    expect(object.hasPropertyPhraseText).toBe(true);
    expect(object.tripleSlot?.slot).toBe("object");

    const subject = tripleAttemptState(TRIPLE, 3, [], PHRASES); // caret inside "Ada"
    expect(subject.hasPropertyPhraseText).toBe(true);
    expect(subject.tripleSlot?.slot).toBe("subject");
  });

  it("opens the gate on a committed pill and distinguishes a property pill (CK4)", () => {
    const withEntityPill = tripleAttemptState("", 0, [pill([0, 12], "entity")], PHRASES);
    expect(withEntityPill.hasCommittedPill).toBe(true);
    expect(withEntityPill.hasCommittedPropertyPill).toBe(false);

    const withPropertyPill = tripleAttemptState(
      "",
      0,
      [pill([0, 12], "entity"), pill([13, 26], "property")],
      PHRASES
    );
    expect(withPropertyPill.hasCommittedPill).toBe(true);
    expect(withPropertyPill.hasCommittedPropertyPill).toBe(true);
  });

  it("counts only pills, not gaps, as committed", () => {
    const gapOnly = tripleAttemptState(
      "Ada Lovelace",
      12,
      [{ kind: "gap", range: [0, 12] }],
      PHRASES
    );
    expect(gapOnly.hasCommittedPill).toBe(false);
    expect(gapOnly.hasCommittedPropertyPill).toBe(false);
  });

  it("stays inert with no property vocabulary attached", () => {
    const s = tripleAttemptState(TRIPLE, TRIPLE.length, [], undefined);
    expect(s.isVerbLessQuery).toBe(true);
    expect(s.hasPropertyPhraseText).toBe(false);
    expect(s.tripleSlot).toBeNull();
  });
});

describe("computeHasCommittedPillBeforeCaret (PG2 fix round 2)", () => {
  it("root cause: a bare word matching a known KIND auto-pills caret-free, so hasCommittedPill over-fires for a plain search that hasn't typed anything past it", () => {
    // `committedSegments` (see useComposerParseState) is always computed with
    // caret=undefined, so a word matching a known node kind pills immediately —
    // even while it's still the very term the user is typing (e.g. bare "volcano").
    const query = "volcano";
    const caret = query.length;
    const committedSegments = segment(query, undefined, new Set(["volcano"]));
    expect(committedSegments).toContainEqual(
      expect.objectContaining({ kind: "pill", range: [0, query.length] })
    );
    // The over-broad signal — this is what leaked the `?` row into the live app.
    expect(tripleAttemptState(query, caret, committedSegments, []).hasCommittedPill).toBe(true);
    // The fix: caret-relative, so a lone pill with nothing typed after it doesn't count.
    expect(computeHasCommittedPillBeforeCaret(committedSegments, caret)).toBe(false);
  });

  it("a committed pill FOLLOWED by further input does count", () => {
    const query = "volcano typ";
    const caret = query.length;
    const committedSegments = segment(query, undefined, new Set(["volcano"]));
    expect(computeHasCommittedPillBeforeCaret(committedSegments, caret)).toBe(true);
  });

  it("counts only pills ending strictly before caret, matching pillsBefore's flush-at-caret exclusion", () => {
    const pillAt = (range: [number, number]): CommittedSegmentLike => ({ kind: "pill", range });
    expect(computeHasCommittedPillBeforeCaret([pillAt([0, 5])], 5)).toBe(false); // flush
    expect(computeHasCommittedPillBeforeCaret([pillAt([0, 5])], 6)).toBe(true); // space after
    expect(computeHasCommittedPillBeforeCaret([{ kind: "gap", range: [0, 5] }], 5)).toBe(false); // gap only
  });
});
