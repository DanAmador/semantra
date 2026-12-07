import { describe, expect, it } from "vitest";

import { compileWikidataExpand, compileWikidataMatch } from "./queryCompiler";

describe("compileWikidataMatch", () => {
  it("uses allowlisted identifiers and clamps limit", () => {
    const text = compileWikidataMatch({
      kind: "match", type: { id: "Q5", label: "human" }, limit: 10000,
      predicates: [{ kind: "entity", property: { id: "P19", label: "place of birth" }, value: { id: "Q64", label: "Berlin" } }],
    });
    expect(text).toContain("wdt:P31 wd:Q5");
    expect(text).toContain("wdt:P19 wd:Q64");
    expect(text).toContain("LIMIT 200");
  });
});

describe("compileWikidataExpand", () => {
  const placeOfBirth = { id: "P19", label: "place of birth" };
  const berlin = { id: "Q64", label: "Berlin" };

  it("compiles direction in as ?item wdt:P wd:Q, with an OPTIONAL P31 projection", () => {
    const text = compileWikidataExpand({
      kind: "expand", anchor: berlin, property: placeOfBirth, direction: "in", limit: 80,
    });
    expect(text).toContain("?item wdt:P19 wd:Q64 .");
    expect(text).toContain("LIMIT 80");
    // T7fix: expand results must resolve their own type (Option A), the same
    // way match/multi-hop already do — this used to assert the opposite
    // (`.not.toContain`), which was the bug: no P31 projection meant every
    // expand node came back `type: undefined`.
    expect(text).toContain("OPTIONAL { ?item wdt:P31 ?itemInstance . }");
    expect(text).toContain("?itemInstanceLabel");
  });

  it("bounds LIMIT to the anchor/property enumeration, not the P31 fan-out", () => {
    // T7fix regression guard: LIMIT must sit inside an inner sub-select that
    // wraps ONLY the anchor/property pattern, and the P31 OPTIONAL (the
    // fan-out source) must live in the OUTER block, after that sub-select
    // closes. If LIMIT ever regresses to bounding the flat/outer solution set
    // again — i.e. sits after the P31 OPTIONAL instead of before it — an item
    // with several P31 values would consume several of the limit's slots,
    // silently starving the result set below the requested count. A plain
    // substring check on "LIMIT 80" can't catch that: it's true either way.
    const text = compileWikidataExpand({
      kind: "expand", anchor: berlin, property: placeOfBirth, direction: "in", limit: 80,
    });

    const innerSelectIndex = text.indexOf("SELECT ?item WHERE {");
    const limitIndex = text.indexOf("LIMIT 80");
    const optionalP31Index = text.indexOf("OPTIONAL { ?item wdt:P31 ?itemInstance . }");
    const outerCloseIndex = text.lastIndexOf("}");

    expect(innerSelectIndex).toBeGreaterThan(-1);
    expect(limitIndex).toBeGreaterThan(-1);
    expect(optionalP31Index).toBeGreaterThan(-1);

    // The inner enumeration (and its LIMIT) must precede the P31 OPTIONAL,
    // and only one "LIMIT" may appear at all — an outer LIMIT would mean the
    // clamp is (again) bounding the post-fan-out solution set.
    expect(innerSelectIndex).toBeLessThan(limitIndex);
    expect(limitIndex).toBeLessThan(optionalP31Index);
    expect(text.match(/LIMIT/g)).toHaveLength(1);

    // There is no outer "LIMIT n" trailing the closing brace of the WHERE
    // block (the shape the bug produced).
    expect(text.slice(outerCloseIndex)).not.toMatch(/LIMIT/);
  });

  it("compiles direction out as wd:Q wdt:P ?item", () => {
    const text = compileWikidataExpand({
      kind: "expand", anchor: berlin, property: placeOfBirth, direction: "out", limit: 80,
    });
    expect(text).toContain("wd:Q64 wdt:P19 ?item .");
  });

  it("throws on an invalid anchor id", () => {
    expect(() => compileWikidataExpand({
      kind: "expand", anchor: { id: "x", label: "bad" }, property: placeOfBirth, direction: "in", limit: 80,
    })).toThrow("Invalid Wikidata entity id: x");
  });
});
