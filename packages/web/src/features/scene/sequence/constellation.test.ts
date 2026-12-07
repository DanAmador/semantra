import { describe, expect, it } from "vitest";

import { layoutConstellation } from "./constellation";

import type { BlockStats } from "@/entities/query/model/blockStats";


const opts = { width: 152, height: 92 };

const stats = (kinds: Array<[string, number]>, edges = 10): BlockStats => ({
  nodes: kinds.reduce((n, [, c]) => n + c, 0),
  edges,
  kinds: kinds.map(([kind, count]) => ({ kind, count })),
});

describe("layoutConstellation", () => {
  it("draws the same geometry for the same stats every time", () => {
    const a = layoutConstellation(stats([["human", 30], ["city", 17]]), opts);
    const b = layoutConstellation(stats([["human", 30], ["city", 17]]), opts);
    expect(a).toEqual(b);
  });

  it("keeps a kind in the same spot as its count changes", () => {
    const small = layoutConstellation(stats([["human", 3]]), opts);
    const large = layoutConstellation(stats([["human", 300]]), opts);
    expect(small.dots[0]!.cx).toBe(large.dots[0]!.cx);
    expect(small.dots[0]!.cy).toBe(large.dots[0]!.cy);
  });

  it("scales dot AREA with count, so radius scales with the square root", () => {
    const [big, small] = layoutConstellation(stats([["a", 100], ["b", 25]]), {
      ...opts,
      minRadius: 0,
      maxRadius: 10,
    }).dots;
    expect(big!.r).toBeCloseTo(10);
    expect(small!.r).toBeCloseTo(5);
  });

  it("keeps every dot inside the frame", () => {
    const { dots } = layoutConstellation(
      stats([["a", 1], ["b", 2], ["c", 3], ["d", 4], ["e", 5], ["f", 6]]),
      opts,
    );
    for (const dot of dots) {
      expect(dot.cx - dot.r).toBeGreaterThanOrEqual(0);
      expect(dot.cx + dot.r).toBeLessThanOrEqual(opts.width);
      expect(dot.cy - dot.r).toBeGreaterThanOrEqual(0);
      expect(dot.cy + dot.r).toBeLessThanOrEqual(opts.height);
    }
  });

  it("caps the dot count so a wide-schema block stays legible", () => {
    const many = stats(Array.from({ length: 20 }, (_, i) => [`k${i}`, 20 - i]));
    expect(layoutConstellation(many, opts).dots).toHaveLength(8);
  });

  it("sketches no edges when the block has none", () => {
    expect(layoutConstellation(stats([["a", 1], ["b", 1]], 0), opts).edges).toEqual([]);
  });

  it("returns an empty constellation for an empty block", () => {
    expect(layoutConstellation(stats([], 0), opts)).toEqual({ dots: [], edges: [] });
  });
});
