import { describe, expect, it } from "vitest";

import { isRemoteQueryCandidate } from "./useRemoteQueryProposal";

// The gate that decides whether typed text is worth handing to the async `parseRemoteQuery`: a leading verb always qualifies, a verb-less phrase only when it carries a known property phrase.
describe("isRemoteQueryCandidate", () => {
  const phrases = ["place of birth", "occupation"];

  it("admits leading find/fetch verbs regardless of phrases", () => {
    expect(isRemoteQueryCandidate("find human where birthplace:berlin", [])).toBe(true);
    expect(isRemoteQueryCandidate("fetch path a to b", [])).toBe(true);
    expect(isRemoteQueryCandidate("find ada", undefined)).toBe(true);
    // One path verb (#262): plain path is parsed too; `parseRemoteQuery` answers it only when the
    // Scene draws no route between the ends.
    expect(isRemoteQueryCandidate("path a to b", [])).toBe(true);
  });

  it("admits a verb-less phrase that carries a known property phrase", () => {
    expect(isRemoteQueryCandidate("? place of birth Berlin", phrases)).toBe(true);
    expect(isRemoteQueryCandidate("Ada Lovelace place of birth ?", phrases)).toBe(true);
    expect(isRemoteQueryCandidate("human place of birth Berlin", phrases)).toBe(true);
  });

  it("rejects a verb-less phrase when no property phrases are supplied (inert)", () => {
    expect(isRemoteQueryCandidate("? place of birth Berlin", [])).toBe(false);
    expect(isRemoteQueryCandidate("? place of birth Berlin", undefined)).toBe(false);
  });

  it("rejects ordinary text with no verb and no known phrase", () => {
    expect(isRemoteQueryCandidate("Ada Lovelace Berlin", phrases)).toBe(false);
    expect(isRemoteQueryCandidate("berlin", phrases)).toBe(false);
  });

  it("matches property phrases whole-word only (no substring misfire)", () => {
    // "place of birth" buried inside longer words must NOT trigger.
    expect(isRemoteQueryCandidate("misplace of birthday", ["place of birth"])).toBe(false);
  });

  describe("CK1 — bare resolved entity ref (no verb, no property phrase)", () => {
    it("admits a bare `Label (Id)` ref with no leading verb", () => {
      expect(isRemoteQueryCandidate("banana (Q503)", undefined)).toBe(true);
      expect(isRemoteQueryCandidate("banana (Q503)", [])).toBe(true);
      expect(isRemoteQueryCandidate("banana (Q503)", phrases)).toBe(true);
    });

    it("still admits a verb-led ref (falls through the leading-verb branch, not this one)", () => {
      expect(isRemoteQueryCandidate("find banana (Q503)", undefined)).toBe(true);
    });

    it("does NOT treat a completed triple's `subject P object(Id)` shape as a bare entity ref", () => {
      // The whole text also ends in `(Id)`, but a property phrase is present;
      // this must stay on the triple path, not be misread as a bare lookup.
      expect(isRemoteQueryCandidate("human (Q5) place of birth Berlin (Q64)", ["place of birth"])).toBe(
        true
      );
    });

    it("rejects plain text with no ref shape at all (ordinary in-progress entity search)", () => {
      expect(isRemoteQueryCandidate("banana", undefined)).toBe(false);
      expect(isRemoteQueryCandidate("Ada Lovelace", undefined)).toBe(false);
    });
  });
});
