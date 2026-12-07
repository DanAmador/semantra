import { describe, expect, it } from "vitest";

import { MIN_SEARCH_CHARS } from "./entitySearchTerm";
import { paletteEmptyMessage } from "./PaletteSuggestionList";

/**
 * PG8: the palette's empty state used to pick its line from
 * `canSearchEntities && entitySearchTerm.length >= 3`, so the "type more" hint doubled as
 * the catch-all for an unrelated condition. `entitySearchTerm` is deliberately `""` while
 * the caret sits in a predicate slot, which is how a sixteen-character input ended up
 * being told to type three characters. These pin that the hint now keys on what the user
 * typed and on nothing else.
 *
 * Fix round (review finding 4): the `No matches for '<term>'` branch and its `canSearchEntities`
 * input are gone — past the floor in the `idle` status the assembler's fallback always
 * fills the list, so that line could no longer render, and the tests pinning it were
 * pinning dead branches. The "no matches" the user actually sees is `noMatchFallback`'s
 * note row, covered in `assembleSuggestions.test.ts`.
 */
describe("paletteEmptyMessage", () => {
  const base = { entitySearchPending: false };

  it("asks for more characters only when fewer than the floor were typed", () => {
    expect(paletteEmptyMessage({ ...base, trimmedQueryLength: 2 })).toBe(
      "Type at least 3 characters to search."
    );
  });

  it("PG8: never asks for more characters once the user is past the floor", () => {
    for (const entitySearchPending of [true, false]) {
      const message = paletteEmptyMessage({
        trimmedQueryLength: "volcano formation".length,
        entitySearchPending,
      });
      expect(message ?? "").not.toMatch(/type at least/i);
    }
  });

  it("PG8: the exact live state (long input, search never asked) says nothing at all", () => {
    // The teaching rows from `assembleSuggestions` are the answer here; a second line
    // above them would only add noise.
    expect(
      paletteEmptyMessage({ ...base, trimmedQueryLength: "volcano formation".length })
    ).toBeNull();
  });

  // Review finding 3's other half: the assembler holds its rows back while a search is in
  // flight, so this window is genuinely empty. It must not be filled with a verdict.
  it("names the in-flight search rather than pre-judging its result", () => {
    const message = paletteEmptyMessage({ trimmedQueryLength: 7, entitySearchPending: true });
    expect(message).toBe("Searching…");
    expect(message).not.toMatch(/no matches/i);
  });

  it("prints the floor it actually enforces, so the number cannot drift from the threshold", () => {
    const message = paletteEmptyMessage({ ...base, trimmedQueryLength: 0 });
    expect(message).toContain(String(MIN_SEARCH_CHARS));
  });

  // Standing owner ruling: em dashes read as an AI tell in user-visible copy.
  it("uses no em dashes", () => {
    for (const trimmedQueryLength of [0, 2, 20]) {
      for (const entitySearchPending of [true, false]) {
        const message = paletteEmptyMessage({ trimmedQueryLength, entitySearchPending });
        expect(message ?? "").not.toContain("—");
      }
    }
  });
});
