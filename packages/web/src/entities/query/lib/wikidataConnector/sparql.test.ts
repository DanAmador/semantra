import { describe, expect, it } from "vitest";

import {
  BATCH_EXPAND_HARD_CAP,
  buildBatchExpandQuery,
  WIKIDATA_ENTITY_PREFIX,
} from "./sparql";

describe("buildBatchExpandQuery", () => {
  it("bins every entity into one VALUES clause and projects ?item for attribution", () => {
    const q = buildBatchExpandQuery(["Q1", "Q42", "Q9"], 80, "both");
    expect(q).toContain("VALUES ?item { wd:Q1 wd:Q42 wd:Q9 }");
    // ?item must be selected so rows can be attributed back to their source node.
    expect(q).toMatch(/SELECT \?item /);
    expect(q).toContain(WIKIDATA_ENTITY_PREFIX);
  });

  it("includes both directions for 'both', and only one otherwise", () => {
    const both = buildBatchExpandQuery(["Q1"], 80, "both");
    expect(both).toContain("UNION");
    expect(both).toContain('BIND("out" AS ?direction)');
    expect(both).toContain('BIND("in" AS ?direction)');

    const out = buildBatchExpandQuery(["Q1"], 80, "out");
    expect(out).not.toContain("UNION");
    expect(out).toContain('BIND("out" AS ?direction)');
    expect(out).not.toContain('BIND("in" AS ?direction)');
  });

  it("scales the row cap by item count but never exceeds the hard cap", () => {
    expect(buildBatchExpandQuery(["Q1", "Q2"], 80, "both")).toContain(`LIMIT ${80 * 2}`);
    // 10 items × 80 = 800 → clamped to the hard cap.
    const many = Array.from({ length: 10 }, (_, i) => `Q${i}`);
    expect(buildBatchExpandQuery(many, 80, "both")).toContain(`LIMIT ${BATCH_EXPAND_HARD_CAP}`);
  });
});
