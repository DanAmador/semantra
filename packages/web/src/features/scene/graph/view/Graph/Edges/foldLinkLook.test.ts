import { describe, expect, it } from "vitest";

import { FOLD_LINK_WIDTH_MAX, foldLinkWidthBoost, foldLinkWidthFactor } from "./foldLinkLook";

describe("foldLinkWidthFactor", () => {
  it("is one for a link that stands for one connection, or for no count at all", () => {
    expect(foldLinkWidthFactor(undefined)).toBe(1);
    expect(foldLinkWidthFactor(0)).toBe(1);
    expect(foldLinkWidthFactor(1)).toBe(1);
  });

  it("grows with every doubling of the count", () => {
    const widths = [2, 4, 8, 16, 32].map(foldLinkWidthFactor);
    expect(widths[0]).toBeGreaterThan(1);
    for (let at = 1; at < widths.length; at += 1) expect(widths[at]).toBeGreaterThan(widths[at - 1]!);
    // Equal steps per doubling.
    expect(widths[2]! - widths[1]!).toBeCloseTo(widths[1]! - widths[0]!, 10);
  });

  it("is bounded, so a link that stands for thousands does not swallow the Scene", () => {
    expect(foldLinkWidthFactor(10_000_000)).toBe(FOLD_LINK_WIDTH_MAX);
    for (const count of [64, 500, 5_000]) expect(foldLinkWidthFactor(count)).toBeLessThanOrEqual(FOLD_LINK_WIDTH_MAX);
  });

  it("keeps room between a middling link and a heavy one: the cap comes at a few hundred connections", () => {
    expect(foldLinkWidthFactor(300)).toBe(FOLD_LINK_WIDTH_MAX);
    expect(foldLinkWidthFactor(64)).toBeLessThan(FOLD_LINK_WIDTH_MAX - 0.5);
  });
});

describe("foldLinkWidthBoost", () => {
  it("is zero for an ordinary link, whatever count it happens to carry", () => {
    expect(foldLinkWidthBoost({})).toBe(0);
    expect(foldLinkWidthBoost({ count: 50 })).toBe(0);
    expect(foldLinkWidthBoost({ fold: false, count: 50 })).toBe(0);
  });

  it("is the factor less one for a fold link, so a buffer that is zero everywhere is a link of normal width", () => {
    expect(foldLinkWidthBoost({ fold: true, count: 1 })).toBe(0);
    expect(foldLinkWidthBoost({ fold: true, count: 8 })).toBeCloseTo(foldLinkWidthFactor(8) - 1, 10);
  });
});
