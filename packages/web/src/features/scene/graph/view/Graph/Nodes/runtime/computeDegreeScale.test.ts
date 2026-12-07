import { describe, expect, it } from "vitest";

import { computeDegreeScale, FOLD_HUB_SCALE_MAX, foldHubScale, visualEdgeCount } from "./computeDegreeScale";

describe("visualEdgeCount", () => {
  it("is the node's links, at least 1", () => {
    expect(visualEdgeCount({})).toBe(1);
    expect(visualEdgeCount({ edgeCount: 0 })).toBe(1);
    expect(visualEdgeCount({ edgeCount: 7 })).toBe(7);
  });

  it("is the links a collapsed node stands for", () => {
    expect(visualEdgeCount({ edgeCount: 2, isCollapsed: true, frozenVisualEdgeCount: 40 })).toBe(40);
    expect(visualEdgeCount({ edgeCount: 2, frozenVisualEdgeCount: 40 })).toBe(2);
  });
});

describe("foldHubScale", () => {
  it("is 1 for a node that holds no Group", () => {
    expect(foldHubScale(undefined)).toBe(1);
    expect(foldHubScale(0)).toBe(1);
    expect(foldHubScale(1)).toBe(1);
  });

  it("grows with the members held, and is bounded", () => {
    expect(foldHubScale(2)).toBeGreaterThan(1);
    expect(foldHubScale(40)).toBeGreaterThan(foldHubScale(5));
    expect(foldHubScale(700)).toBeGreaterThan(foldHubScale(40));
    expect(foldHubScale(33_000_000)).toBe(FOLD_HUB_SCALE_MAX);
  });

  it("tells a pair from a mid-sized Group from a big one, on the sizes the Graphify graph's hubs hold", () => {
    // Members held by the median, 90th percentile and largest hub at the finest rung (2, 4, 13, 1,715)
    // and at the coarsest (30, 585, 2,615), measured by foldScale.test.tsx.
    const sizes = [2, 4, 13, 30, 585, 1_715, 2_615].map(foldHubScale);
    for (let at = 1; at < sizes.length; at += 1) expect(sizes[at]!).toBeGreaterThan(sizes[at - 1]!);
    // The coarsest rung's top tenth stands clear of its median: more than half again.
    expect(foldHubScale(585) / foldHubScale(30)).toBeGreaterThan(1.4);
    // And the biggest Group of that graph is under the cap, so the cap is not what tells hubs apart.
    expect(foldHubScale(2_615)).toBeLessThan(FOLD_HUB_SCALE_MAX);
  });

  it("makes a hub clearly bigger than the busiest ordinary node only once it holds a real Group", () => {
    const busiest = computeDegreeScale(8);
    const hubAtCap = computeDegreeScale(8) * foldHubScale(40);
    expect(hubAtCap).toBeGreaterThan(busiest * 1.5);
  });
});
