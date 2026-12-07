import { describe, expect, it } from "vitest";

import { isCommandShaped, STRUCTURAL_VERB_WORDS } from "./structuralVerbs";

describe("isCommandShaped", () => {
  it("is true for every structural verb the grammar registers, leading the input", () => {
    for (const verb of STRUCTURAL_VERB_WORDS) {
      expect(isCommandShaped(`${verb} something`)).toBe(true);
      expect(isCommandShaped(`  ${verb.toUpperCase()} something`)).toBe(true);
    }
  });

  it.each([
    "hide human",
    "highlight kind:human",
    "label Ada",
    "dim human",
    "attract human",
    "not human",
    "@q1",
    "Ada +1 neighbor",
    "entity:Q5",
    // #124: `group:` names a Group, so `show` of one is a command too.
    "show group:services",
    "match [community_name = x]",
    "match all",
    "match: Person",
    "match kind:Person",
    "[type = code]",
    "Person[year>2020]",
    "Ada --> Bob",
    "Ada -authored-> Bob",
    "select selected",
  ])("is true for traversal-shaped input: %s", (text) => {
    expect(isCommandShaped(text)).toBe(true);
  });

  it.each([
    "Ada Lovelace",
    "Charles Babbage",
    "Loading Screen",
    "Hideo Kojima",
    "Group of Seven",
    "labelled",
    "Matchbox Twenty",
    // Review C1 and I1: titles that merely contain grammar words.
    "Match Point",
    "match.ts",
    "The Theory of Everything",
    "All Quiet on the Western Front",
    "And Then There Were None",
    "Spider-Man",
    "Mission - Impossible",
    "all",
    "everything",
  ])(
    "is false for a plain name: %s",
    (text) => {
      expect(isCommandShaped(text)).toBe(false);
    }
  );
});
