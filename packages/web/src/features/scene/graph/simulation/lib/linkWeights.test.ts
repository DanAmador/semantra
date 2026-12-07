import { describe, expect, it } from "vitest";

import {
  buildLinkWeights,
  containmentRelationsOf,
  createLinkWeightsCache,
  CROSS_LINK_LEAN,
  CROSS_LINK_SHARE,
  groupLinkHolding,
  HOLDING_LINK_SHARE,
  treeLinkHolding,
  type LinkWeightsLayout,
} from "./linkWeights";

import { groupingKeyVocabulary } from "@/features/scene/derivation/groupings/groupingVocabulary";

/** A layout of these links, as the simulation buffers hold it. */
const layoutOf = (links: readonly [string, string, string | null][]): LinkWeightsLayout => {
  const nodeIds: string[] = [];
  const indexOf = (id: string) => {
    let index = nodeIds.indexOf(id);
    if (index < 0) index = nodeIds.push(id) - 1;
    return index;
  };
  const pairs = links.flatMap(([source, target]) => [indexOf(source), indexOf(target)]);
  return {
    nodeIds,
    links: Uint32Array.from(pairs),
    linkCount: links.length,
    linkRelations: links.map(([, , relation]) => relation),
  };
};

describe("which relations hold a tree: containment against cross-links (#116)", () => {
  const graph = (sourceId?: string) => ({
    nodes: ["file", "cls", "fn", "other"].map((id) => ({ id, label: id, ...(sourceId ? { sourceId } : {}) })),
    links: [
      { source: "file", target: "cls", type: "contains" },
      { source: "cls", target: "fn", type: "method" },
      { source: "fn", target: "other", type: "calls" },
      { source: "file", target: "other", type: "imports" },
      { source: "fn", target: "cls", type: "references" },
      { source: "cls", target: "other", type: "part_of" },
    ],
  });

  it("reads Graphify's containment names for live data: contains and method hold, calls, imports and references lean", () => {
    const containment = containmentRelationsOf(groupingKeyVocabulary(graph()).relations);
    expect([...containment].sort()).toEqual(["contains", "method"]);
  });

  it("reads an imported Dataset's Blueprint: its containment relations hold, dependency and similarity ones lean", () => {
    // The Blueprint says `part_of` is containment and `contains` is not (a corrected import).
    const blueprint = {
      groupFields: new Set<string>(),
      containment: new Map([
        ["part_of", true],
        ["contains", false],
        ["method", false],
        ["calls", false],
        ["imports", false],
        ["references", false],
      ]),
    };
    const containment = containmentRelationsOf(groupingKeyVocabulary(graph("ds"), () => blueprint).relations);
    expect([...containment]).toEqual(["part_of"]);
  });
});

describe("buildLinkWeights", () => {
  it("gives holding links the full share and cross-links the small one, parallel to the layout's links", () => {
    const layout = layoutOf([
      ["a", "b", "contains"],
      ["b", "c", "calls"],
      ["c", "a", null],
    ]);
    const weights = buildLinkWeights(layout, {
      key: "k",
      holds: (_source, _target, relation) => relation === "contains",
    });
    expect(Array.from(weights.strengths)).toEqual([HOLDING_LINK_SHARE, CROSS_LINK_SHARE, CROSS_LINK_SHARE].map(Math.fround));
    expect(weights.holding).toBe(1);
    expect(weights.distances).toBeNull();
    expect(weights.key).toBe("k");
  });

  it("keeps a length only where the rule gives one", () => {
    const layout = layoutOf([
      ["a", "b", null],
      ["b", "c", null],
    ]);
    const weights = buildLinkWeights(layout, {
      key: "k",
      holds: () => true,
      restLengthOf: (source) => (source === "a" ? 120 : null),
    });
    expect(Array.from(weights.distances!)).toEqual([120, 0]);
  });

  it("is cached per layout and rule key", () => {
    const cache = createLinkWeightsCache();
    const layout = layoutOf([["a", "b", null]]);
    const rule = { key: "one", holds: () => true };
    const first = cache.get(layout, rule);
    expect(cache.get(layout, rule)).toBe(first);
    expect(cache.get(layout, { ...rule, key: "two" })).not.toBe(first);
    expect(cache.get(layoutOf([["a", "b", null]]), { ...rule, key: "two" })).not.toBe(first);
  });
});

describe("treeLinkHolding: Tree mode's links (#116 comment)", () => {
  // root -> a -> b, a -> c (b and c siblings); b and c also call each other.
  const parentOf = new Map([
    ["a", "root"],
    ["b", "a"],
    ["c", "a"],
  ]);
  const targets = new Map([
    ["a", { x: 0, y: 0, z: 0 }],
    ["b", { x: 300, y: 0, z: 0 }],
    ["c", { x: 0, y: 400, z: 0 }],
  ]);
  const rule = (planeNormal: { x: number; y: number; z: number } | null = null) =>
    treeLinkHolding({ key: "tree", parentOf, targets, containment: new Set(["contains"]), minRest: 60, planeNormal });

  it("holds the tree's edges at the length the tree gives them, and leans cross-links a fifth closer", () => {
    const weights = buildLinkWeights(
      layoutOf([
        ["a", "b", "imports"],
        ["c", "a", null],
        ["b", "c", "calls"],
      ]),
      rule(),
    );
    expect(Array.from(weights.strengths)).toEqual([1, 1, CROSS_LINK_SHARE].map(Math.fround));
    expect(weights.distances![0]).toBeCloseTo(300);
    expect(weights.distances![1]).toBeCloseTo(400);
    // b and c sit 500 apart in the tree: a cross-link asks for 400.
    expect(weights.distances![2]).toBeCloseTo(CROSS_LINK_LEAN * 500);
  });

  it("holds a containment link that is not a tree edge, and never asks a cross-link for less than the link force's length", () => {
    const near = new Map([...targets, ["d", { x: 10, y: 0, z: 0 }]]);
    const weights = buildLinkWeights(
      layoutOf([
        ["b", "c", "contains"],
        ["a", "d", "calls"],
      ]),
      treeLinkHolding({ key: "tree", parentOf, targets: near, containment: new Set(["contains"]), minRest: 60 }),
    );
    expect(weights.strengths[0]).toBe(HOLDING_LINK_SHARE);
    expect(weights.distances![1]).toBe(60);
  });

  it("keeps the flattened length in 2D", () => {
    const tilted = new Map([
      ["a", { x: 0, y: 0, z: 0 }],
      ["b", { x: 300, y: 0, z: 400 }],
    ]);
    const weights = buildLinkWeights(
      layoutOf([["a", "b", null]]),
      treeLinkHolding({
        key: "tree",
        parentOf,
        targets: tilted,
        containment: new Set(),
        minRest: 60,
        planeNormal: { x: 0, y: 0, z: 1 },
      }),
    );
    expect(weights.distances![0]).toBeCloseTo(300);
  });
});

describe("groupLinkHolding: a layout by Groups (#116)", () => {
  const groupOf = (id: string) => ({ a1: "A", a2: "A", b1: "B" })[id] ?? null;

  it("holds links inside one Group at the link force's length, and leans links between Groups", () => {
    const targets = new Map([
      ["a1", { x: 0, y: 0, z: 0 }],
      ["a2", { x: 50, y: 0, z: 0 }],
      ["b1", { x: 1000, y: 0, z: 0 }],
    ]);
    const weights = buildLinkWeights(
      layoutOf([
        ["a1", "a2", null],
        ["a1", "b1", null],
        ["x", "y", null],
      ]),
      groupLinkHolding({ key: "g", groupOf, targets, minRest: 270 }),
    );
    // Two nodes in no Group count as one Group.
    expect(Array.from(weights.strengths)).toEqual([1, CROSS_LINK_SHARE, 1].map(Math.fround));
    expect(Array.from(weights.distances!)).toEqual([0, CROSS_LINK_LEAN * 1000, 0]);
  });

  it("keeps the link force's length for every link without targets", () => {
    const weights = buildLinkWeights(layoutOf([["a1", "b1", null]]), groupLinkHolding({ key: "g", groupOf, minRest: 270 }));
    expect(weights.strengths[0]).toBe(Math.fround(CROSS_LINK_SHARE));
    expect(weights.distances).toBeNull();
  });
});
