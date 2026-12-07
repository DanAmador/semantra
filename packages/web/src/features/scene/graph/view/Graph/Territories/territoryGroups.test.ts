import { describe, expect, it, vi } from "vitest";

import {
  buildGroupAdjacency,
  resolveTerritoryGroups,
  type TerritoryNodeInput,
} from "./territoryGroups";

const node = (id: string, properties?: Record<string, unknown>): TerritoryNodeInput => ({
  id,
  properties,
});

const noLouvain = () => {
  throw new Error("Louvain must not run when every node carries a community");
};

describe("resolveTerritoryGroups: which group each node belongs to", () => {
  it("uses the node's `community` property when the dataset has it, and never runs Louvain", () => {
    const louvain = vi.fn(noLouvain);
    const { groups, groupIndexByNode } = resolveTerritoryGroups(
      [node("a", { community: 1 }), node("b", { community: 1 }), node("c", { community: 2 })],
      { source: "community", louvain },
    );
    expect(louvain).not.toHaveBeenCalled();
    expect(groups.map((g) => g.memberIds)).toEqual([["a", "b"], ["c"]]);
    expect(groupIndexByNode.get("a")).toBe(groupIndexByNode.get("b"));
    expect(groupIndexByNode.get("c")).not.toBe(groupIndexByNode.get("a"));
  });

  it("the `community` property wins over Louvain; a dataset without it falls back to Louvain", () => {
    const louvain = vi.fn(() => new Map([["a", 0], ["b", 0], ["x", 0], ["y", 0]]));
    const { groupIndexByNode } = resolveTerritoryGroups(
      [
        { ...node("a", { community: "core" }), sourceId: "graphify" },
        { ...node("b", { community: "edge" }), sourceId: "graphify" },
        { ...node("x"), sourceId: "wikidata" },
        { ...node("y"), sourceId: "wikidata" },
      ],
      { source: "community", louvain },
    );
    // Louvain is asked only about the nodes that need it.
    expect(louvain).toHaveBeenCalledWith(["x", "y"]);
    // a and b share a Louvain community but not a `community` value: they stay apart.
    expect(groupIndexByNode.get("a")).not.toBe(groupIndexByNode.get("b"));
    // x and y have no property, so the Louvain fallback groups them.
    expect(groupIndexByNode.get("x")).toBe(groupIndexByNode.get("y"));
    expect(groupIndexByNode.get("x")).not.toBe(groupIndexByNode.get("a"));
  });

  it("falls back to the scene's Louvain communities when no node has the property, calling it once", () => {
    const louvain = vi.fn(() => new Map([["a", 0], ["b", 0], ["c", 1], ["d", 1], ["e", 1]]));
    const { groups } = resolveTerritoryGroups(
      [node("a"), node("b"), node("c"), node("d"), node("e")],
      { source: "community", louvain },
    );
    expect(louvain).toHaveBeenCalledTimes(1);
    expect(groups.map((g) => g.memberIds)).toEqual([["c", "d", "e"], ["a", "b"]]);
  });

  it("never runs Louvain inside a dataset that has `community`: its unlabelled nodes get no territory", () => {
    const louvain = vi.fn(noLouvain);
    const { groupIndexByNode } = resolveTerritoryGroups(
      [
        { ...node("a", { community: 1 }), sourceId: "graphify" },
        { ...node("b", { community: 1 }), sourceId: "graphify" },
        { ...node("stray"), sourceId: "graphify" },
      ],
      { source: "community", louvain },
    );
    expect(louvain).not.toHaveBeenCalled();
    expect(groupIndexByNode.has("stray")).toBe(false);
    expect(groupIndexByNode.get("a")).toBe(groupIndexByNode.get("b"));
  });

  it("treats an empty or null `community` as missing", () => {
    const louvain = vi.fn(() => new Map([["a", 3], ["b", 3]]));
    const { groupIndexByNode } = resolveTerritoryGroups(
      [node("a", { community: "" }), node("b", { community: null })],
      { source: "community", louvain },
    );
    expect(louvain).toHaveBeenCalledTimes(1);
    expect(groupIndexByNode.get("a")).toBe(groupIndexByNode.get("b"));
  });

  it("gives a lone node Louvain left on its own no territory, but keeps a one-node group the data names", () => {
    const louvain = vi.fn(() => new Map([["a", 0], ["b", 0], ["lonely", 1]]));
    const { groups, groupIndexByNode } = resolveTerritoryGroups(
      [
        { ...node("a"), sourceId: "wiki" },
        { ...node("b"), sourceId: "wiki" },
        { ...node("lonely"), sourceId: "wiki" },
        { ...node("solo", { community: 9, community_name: "Solo" }), sourceId: "graphify" },
      ],
      { source: "community", louvain },
    );
    expect(groupIndexByNode.get("a")).toBe(groupIndexByNode.get("b"));
    expect(groupIndexByNode.has("lonely")).toBe(false);
    expect(groups.map((g) => g.name)).toContain("Solo");
  });

  it("orders groups largest first, so group index 0 is the biggest", () => {
    const { groups } = resolveTerritoryGroups(
      [
        node("a", { community: "small" }),
        node("b", { community: "big" }),
        node("c", { community: "big" }),
        node("d", { community: "big" }),
        node("e", { community: "mid" }),
        node("f", { community: "mid" }),
      ],
      { source: "community", louvain: noLouvain },
    );
    expect(groups.map((g) => g.memberIds.length)).toEqual([3, 2, 1]);
    expect(groups.map((g) => g.index)).toEqual([0, 1, 2]);
  });
});

describe("resolveTerritoryGroups: group names", () => {
  it("uses `community_name` when present", () => {
    const { groups } = resolveTerritoryGroups(
      [
        node("a", { community: 4, community_name: "Parsers" }),
        node("b", { community: 4, community_name: "Parsers" }),
      ],
      { source: "community", louvain: noLouvain },
    );
    expect(groups[0]?.name).toBe("Parsers");
  });

  it("uses the most common `community_name` among the members", () => {
    const { groups } = resolveTerritoryGroups(
      [
        node("a", { community: 4, community_name: "Parsers" }),
        node("b", { community: 4, community_name: "Parsing" }),
        node("c", { community: 4, community_name: "Parsing" }),
        node("d", { community: 4 }),
      ],
      { source: "community", louvain: noLouvain },
    );
    expect(groups[0]?.name).toBe("Parsing");
  });

  it("names unnamed groups Group N, ranked by size with 1 as the largest", () => {
    const louvain = () =>
      new Map([
        ["a", 7], ["b", 7],
        ["c", 2], ["d", 2], ["e", 2], ["f", 2],
        ["g", 5], ["h", 5], ["i", 5],
      ]);
    const { groups } = resolveTerritoryGroups(
      ["a", "b", "c", "d", "e", "f", "g", "h", "i"].map((id) => node(id)),
      { source: "community", louvain },
    );
    expect(groups.map((g) => [g.name, g.memberIds.length])).toEqual([
      ["Group 1", 4],
      ["Group 2", 3],
      ["Group 3", 2],
    ]);
  });

  it("numbers only the unnamed groups, so named ones leave no gaps", () => {
    const { groups, numberedCount } = resolveTerritoryGroups(
      [
        node("a", { community: 1, community_name: "Big and named" }),
        node("b", { community: 1, community_name: "Big and named" }),
        node("c", { community: 1, community_name: "Big and named" }),
        node("d", { community: 2 }),
        node("e", { community: 2 }),
        node("f", { community: 3 }),
      ],
      { source: "community", louvain: noLouvain },
    );
    expect(groups.map((g) => g.name)).toEqual(["Big and named", "Group 1", "Group 2"]);
    expect(groups.map((g) => g.ordinal)).toEqual([null, 1, 2]);
    expect(numberedCount).toBe(2);
  });

  it("is deterministic: the same nodes in any order give the same groups", () => {
    const nodes = [
      node("a", { community: "x" }),
      node("b", { community: "y" }),
      node("c", { community: "x" }),
      node("d", { community: "y" }),
      node("e", { community: "z" }),
    ];
    const forward = resolveTerritoryGroups(nodes, { source: "community", louvain: noLouvain });
    const backward = resolveTerritoryGroups([...nodes].reverse(), { source: "community", louvain: noLouvain });
    const shape = (r: typeof forward) =>
      r.groups.map((g) => ({ key: g.key, name: g.name, members: [...g.memberIds].sort() }));
    expect(shape(backward)).toEqual(shape(forward));
  });
});

describe("buildGroupAdjacency", () => {
  it("links two groups when any edge crosses between them, symmetric and without duplicates", () => {
    const groupIndexByNode = new Map([
      ["a", 0], ["b", 0], ["c", 1], ["d", 2],
    ]);
    const adjacency = buildGroupAdjacency(
      groupIndexByNode,
      [["a", "c"], ["b", "c"], ["c", "a"], ["a", "b"], ["a", "unknown"]],
      3,
    );
    expect(adjacency).toEqual([[1], [0], []]);
  });
});
