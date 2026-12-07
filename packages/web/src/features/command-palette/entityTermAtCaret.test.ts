import { describe, expect, it } from "vitest";

import { entityTermAtCaret } from "./entityTermAtCaret";

const at = (q: string, caret: number, options?: { propertyPhrases?: readonly string[] }) =>
  entityTermAtCaret(q, caret, options);

describe("entityTermAtCaret", () => {
  it("lookup: the whole post-verb entity (caret anywhere in it)", () => {
    expect(at("find Ada Lovelace", 17)).toEqual({ text: "Ada Lovelace", start: 5, end: 17 });
    expect(at("find Ada Lovelace", 8)).toEqual({ text: "Ada Lovelace", start: 5, end: 17 });
  });

  it("lookup: strips a trailing depth suffix", () => {
    expect(at("find Ada depth 1", 8)).toEqual({ text: "Ada", start: 5, end: 8 });
    expect(at("find Ada depth 1", 14)).toBeNull(); // caret in `depth 1`, no entity term
  });

  it("match type: caret before `where` targets the type only", () => {
    // "find human where place of birth:Berlin", caret in "human"
    expect(at("find human where place of birth:Berlin", 8)).toEqual({ text: "human", start: 5, end: 10 });
  });

  it("match value: caret in the value targets only the value (after the colon)", () => {
    const q = "find human where place of birth:Berlin";
    expect(at(q, q.length)).toEqual({ text: "Berlin", start: 32, end: 38 });
  });

  it("match value: multiple filters — the caret's filter, its value only", () => {
    const q = "find human where place of birth:Berlin and occupation:scientist";
    expect(at(q, q.length)).toEqual({ text: "scientist", start: 54, end: 63 });
  });

  it("path endpoint: the endpoint the caret is in", () => {
    expect(at("path Ada to DNA", 6)).toEqual({ text: "Ada", start: 5, end: 8 });
    expect(at("path Ada to DNA", 14)).toEqual({ text: "DNA", start: 12, end: 15 });
  });

  it("returns null when the caret is on structural text, not an entity term", () => {
    expect(at("find human where place of birth:Berlin", 13)).toBeNull(); // caret in "where"
    expect(at("", 0)).toBeNull();
  });

  it("accepts an existing ref as the term (so re-editing a pill re-searches its label+id)", () => {
    expect(at("find Ada (Q20811)", 17)).toEqual({ text: "Ada (Q20811)", start: 5, end: 17 });
  });

  it("match type: caret exactly at the end of the type word still targets the type", () => {
    // "find human where place of birth:Berlin", caret = 10, right after "human"
    expect(at("find human where place of birth:Berlin", 10)).toEqual({ text: "human", start: 5, end: 10 });
  });

  it("match: a colon-less where filter (property being typed) has no entity term", () => {
    // "find human where occupation", caret in the half-typed property, no value yet
    const q = "find human where occupation";
    expect(at(q, q.length)).toBeNull();
  });

  describe("triple (verb-less)", () => {
    const phrases = ["place of birth"];

    it("triple: caret in the object entity targets it", () => {
      const q = "? place of birth Berlin";
      expect(at(q, q.length, { propertyPhrases: phrases })).toEqual({
        text: "Berlin",
        start: 17,
        end: 23,
      });
    });

    it("triple: caret in a specific subject entity targets it", () => {
      expect(at("Ada Lovelace place of birth ?", 6, { propertyPhrases: phrases })).toEqual({
        text: "Ada Lovelace",
        start: 0,
        end: 12,
      });
    });

    it("triple: caret in the property phrase or on ? returns null", () => {
      expect(at("? place of birth Berlin", 6, { propertyPhrases: phrases })).toBeNull();
      expect(at("Ada Lovelace place of birth ?", 29, { propertyPhrases: phrases })).toBeNull();
    });

    it("without phrases the triple branch is inert", () => {
      expect(at("? place of birth Berlin", 23)).toBeNull();
    });
  });
});
