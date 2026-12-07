import { describe, expect, it } from "vitest";

import {
  findTriplePropertyPivot,
  tripleSlotAtCaret,
  type CommittedSegmentLike,
} from "./tripleSlots";

const phrases = ["place of birth", "occupation"];

describe("findTriplePropertyPivot", () => {
  it("finds a phrase, whole-word bounded", () => {
    const q = "Ada place of birth Berlin";
    expect(findTriplePropertyPivot(q, phrases)).toEqual({
      index: q.indexOf("place of birth"),
      length: "place of birth".length,
    });
  });

  it("returns undefined when no phrase matches", () => {
    expect(findTriplePropertyPivot("Ada Lovelace", phrases)).toBeUndefined();
  });

  it("prefers the longest phrase when phrases overlap", () => {
    const overlapping = ["place", "place of birth"];
    const q = "human place of birth Berlin";
    expect(findTriplePropertyPivot(q, overlapping)).toEqual({
      index: q.indexOf("place of birth"),
      length: "place of birth".length,
    });
  });
});

describe("tripleSlotAtCaret", () => {
  it("is inert (null) when propertyPhrases is empty — the opt-in gate", () => {
    expect(tripleSlotAtCaret("Ada place of birth Berlin", 3, [], [])).toBeNull();
  });

  describe("a property phrase is present in the text", () => {
    const q = "Ada place of birth Berlin";
    const phraseStart = q.indexOf("place of birth");
    const phraseEnd = phraseStart + "place of birth".length;

    it("caret before the phrase = subject, draft is the word at caret", () => {
      expect(tripleSlotAtCaret(q, 3, phrases, [])).toEqual({
        slot: "subject",
        draft: "Ada",
        span: [0, 3],
      });
    });

    it("caret inside the phrase = predicate, span is the WHOLE phrase", () => {
      const caret = phraseStart + 5; // mid-phrase, not a word boundary
      expect(tripleSlotAtCaret(q, caret, phrases, [])).toEqual({
        slot: "predicate",
        draft: "place of birth",
        span: [phraseStart, phraseEnd],
      });
    });

    it("caret right at the end of the phrase still reads as predicate", () => {
      expect(tripleSlotAtCaret(q, phraseEnd, phrases, [])).toEqual({
        slot: "predicate",
        draft: "place of birth",
        span: [phraseStart, phraseEnd],
      });
    });

    it("caret after the phrase = object, draft is the word at caret", () => {
      expect(tripleSlotAtCaret(q, q.length, phrases, [])).toEqual({
        slot: "object",
        draft: "Berlin",
        span: [phraseEnd + 1, q.length],
      });
    });
  });

  describe("no phrase recognized yet in the raw text — falls back to committed pills", () => {
    it("0 pills before caret = subject", () => {
      expect(tripleSlotAtCaret("Ada", 3, phrases, [])).toEqual({
        slot: "subject",
        draft: "Ada",
        span: [0, 3],
      });
    });

    it("a resolved subject pill before caret = predicate", () => {
      // "Ada (Q20811)" committed as one source pill; caret is mid-typing "pl" after it.
      const q = "Ada (Q20811) pl";
      const segments: CommittedSegmentLike[] = [
        { kind: "pill", range: [0, 12], token: { category: "source" } },
      ];
      expect(tripleSlotAtCaret(q, q.length, phrases, segments)).toEqual({
        slot: "predicate",
        draft: "pl",
        span: [13, q.length],
      });
    });

    it("a pill ending flush at the caret does NOT commit — still subject, draft is the word", () => {
      // Live repro (2026-07-24 audit): typing the bare known-kind word "volcano"
      // segments caret-free into a source pill [0,7] while the caret sits at 7.
      // The composer discipline says the current token stays uncommitted until a
      // trailing separator; slot detection must honor that, or the palette dumps
      // the entire unfiltered predicate vocabulary (empty-draft predicate slot).
      const q = "volcano";
      const segments: CommittedSegmentLike[] = [
        { kind: "pill", range: [0, 7], token: { category: "source" } },
      ];
      expect(tripleSlotAtCaret(q, 7, phrases, segments)).toEqual({
        slot: "subject",
        draft: "volcano",
        span: [0, 7],
      });
    });

    it("the same pill with a trailing space typed IS committed = predicate, empty draft", () => {
      const q = "volcano ";
      const segments: CommittedSegmentLike[] = [
        { kind: "pill", range: [0, 7], token: { category: "source" } },
      ];
      expect(tripleSlotAtCaret(q, 8, phrases, segments)).toEqual({
        slot: "predicate",
        draft: "",
        span: [8, 8],
      });
    });

    it("a property pill before caret = object, even if the raw phrase text no longer matches", () => {
      // Synthetic: a property pill is already committed in the segment list
      // (e.g. from a prior edit) but the CURRENT text no longer contains a
      // recognizable phrase — tripleSlotAtCaret still reads the committed
      // pill's category to route to the object slot. Exercises the priority
      // rule independent of how the segments were produced.
      const q = "human (Q5) XYZ Ber";
      const segments: CommittedSegmentLike[] = [
        { kind: "pill", range: [0, 10], token: { category: "source" } },
        { kind: "pill", range: [11, 14], token: { category: "property" } },
      ];
      expect(tripleSlotAtCaret(q, q.length, phrases, segments)).toEqual({
        slot: "object",
        draft: "Ber",
        span: [15, q.length],
      });
    });
  });
});
