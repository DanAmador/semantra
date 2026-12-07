import { describe, expect, it } from "vitest";

import { describeSequenceArc, isPruningArc } from "./sequenceArc";

import type { QuerySequence } from "@/entities/query/model/querySequence";


const seq = (blocks: string[][]): QuerySequence => ({
  id: "s1",
  title: "Arc",
  blocks: blocks.map((enables, i) => ({ id: `b${i}`, enables })),
});

describe("describeSequenceArc", () => {
  it("reports what each block adds and removes relative to its predecessor", () => {
    expect(describeSequenceArc(seq([["a"], ["a", "b"], ["b"]]))).toEqual([
      { index: 0, added: 1, removed: 0 },
      { index: 1, added: 1, removed: 0 },
      { index: 2, added: 0, removed: 1 },
    ]);
  });

  it("treats the first block as pure addition", () => {
    expect(describeSequenceArc(seq([["a", "b"]]))[0]).toEqual({
      index: 0,
      added: 2,
      removed: 0,
    });
  });
});

describe("isPruningArc", () => {
  it("accepts a grow, grow, prune sequence", () => {
    // The final block must remove more than it adds: pruning is the property a
    // declarative model uniquely enables, and an example that only ever grows
    // teaches nobody that scrubbing is reversible.
    expect(isPruningArc(seq([["a"], ["a", "b"], ["a", "b", "c"], ["b"]]))).toBe(true);
  });

  it("rejects a sequence whose final block only grows", () => {
    expect(isPruningArc(seq([["a"], ["a", "b"], ["a", "b", "c"]]))).toBe(false);
  });

  it("rejects a final block that removes exactly as much as it adds", () => {
    expect(isPruningArc(seq([["a", "b"], ["a", "c"]]))).toBe(false);
  });

  it("rejects a sequence with fewer than two blocks", () => {
    expect(isPruningArc(seq([["a"]]))).toBe(false);
    expect(isPruningArc(seq([]))).toBe(false);
  });
});
