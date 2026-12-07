import { describe, expect, it } from "vitest";

import { parsePredicateClauses, splitPredicate } from "./predicate";

describe("splitPredicate", () => {
  it("extracts a bracket and strips it from the base", () => {
    expect(splitPredicate("kind:Person[year>2020]")).toEqual({
      base: "kind:Person",
      clauses: ["year>2020"],
    });
  });
  it("returns base unchanged when there is no bracket", () => {
    expect(splitPredicate("kind:Person")).toEqual({ base: "kind:Person", clauses: [] });
  });
});

describe("parsePredicateClauses", () => {
  it("parses comma-separated clauses into filter effectors", () => {
    const { effectors, diagnostics } = parsePredicateClauses(['year>2020, role="founder"']);
    expect(diagnostics).toHaveLength(0);
    expect(effectors).toEqual([
      { kind: "filter", attr: "year", op: ">", value: "2020" },
      { kind: "filter", attr: "role", op: "=", value: "founder" },
    ]);
  });
  it("prefers the multi-char operator", () => {
    const { effectors } = parsePredicateClauses(["year>=2020"]);
    expect(effectors[0]).toMatchObject({ op: ">=", value: "2020" });
  });
  it("diagnoses a clause with no operator", () => {
    const { diagnostics } = parsePredicateClauses(["year"]);
    expect(diagnostics[0]?.severity).toBe("error");
  });
});
