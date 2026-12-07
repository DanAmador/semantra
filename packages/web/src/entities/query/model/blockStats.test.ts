import { describe, expect, it } from "vitest";

import { deriveBlockStats } from "./blockStats";

describe("deriveBlockStats", () => {
  it("sums nodes and edges across kinds", () => {
    const stats = deriveBlockStats({
      nodeCountsByKind: { human: 30, city: 17 },
      linkCountsByKind: { bornIn: 88 },
    });
    expect(stats.nodes).toBe(47);
    expect(stats.edges).toBe(88);
  });

  it("sorts kinds by descending count, ties broken by name", () => {
    const stats = deriveBlockStats({
      nodeCountsByKind: { zebra: 5, apple: 5, film: 9 },
      linkCountsByKind: {},
    });
    expect(stats.kinds).toEqual([
      { kind: "film", count: 9 },
      { kind: "apple", count: 5 },
      { kind: "zebra", count: 5 },
    ]);
  });

  it("returns an honest zero for an empty scene", () => {
    // statusIsDone is true for a zero-result completion, so a block CAN legitimately
    // settle at nothing. Presence in the stats map, not a non-zero count, is what
    // distinguishes "visited and empty" from "never visited".
    expect(deriveBlockStats({ nodeCountsByKind: {}, linkCountsByKind: {} })).toEqual({
      nodes: 0,
      edges: 0,
      kinds: [],
    });
  });
});
