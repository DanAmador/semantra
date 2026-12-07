import { afterEach, describe, expect, it } from "vitest";

import {
  GROUP_TABLE_WIDTH,
  GroupCentroids,
  countGroupPairs,
  countLinksPerNode,
  edgeGroupsOf,
  groupPairKey,
  groupTableData,
  publishEdgeFocus,
  useEdgeGroupStore,
} from "./edgeGroups";

describe("edgeGroupsOf", () => {
  const regions = new Map([
    ["a", 0],
    ["b", 4],
  ]);

  it("numbers Groups from 1 so 0 can mean none", () => {
    expect(edgeGroupsOf(regions, "a", "b")).toEqual({ source: 1, target: 5 });
  });

  it("gives a node outside every Group 0", () => {
    expect(edgeGroupsOf(regions, "a", "zzz")).toEqual({ source: 1, target: 0 });
    expect(edgeGroupsOf(regions, undefined, "b")).toEqual({ source: 0, target: 5 });
  });

  it("drops a Group past the colour table, rather than index past it", () => {
    const big = new Map([["a", GROUP_TABLE_WIDTH]]);
    expect(edgeGroupsOf(big, "a", "a")).toEqual({ source: 0, target: 0 });
  });
});

describe("groupPairKey", () => {
  it("is the same for a pair in either order", () => {
    expect(groupPairKey(3, 9)).toBe(groupPairKey(9, 3));
    expect(groupPairKey(3, 9)).not.toBe(groupPairKey(3, 8));
  });
});

describe("countGroupPairs", () => {
  it("counts the links that share a pair of Groups, in either direction", () => {
    const regions = new Map([
      ["p1", 0],
      ["p2", 0],
      ["r", 1],
    ]);
    const links = [
      { source: "p1", target: "r" },
      { source: "r", target: "p2" },
      { source: "p1", target: "p2" },
    ];
    const counts = countGroupPairs(regions, links);
    expect(counts.get(groupPairKey(1, 2))).toBe(2);
    expect(counts.get(groupPairKey(1, 1))).toBe(1);
  });

  it("reads an endpoint that is a node object as well as an id", () => {
    const regions = new Map([["p", 0]]);
    const counts = countGroupPairs(regions, [{ source: { id: "p" }, target: "p" }]);
    expect(counts.get(groupPairKey(1, 1))).toBe(1);
  });
});

describe("groupTableData", () => {
  it("writes one linear colour per Group, with the table's width fixed, and a row of focus flags", () => {
    const data = groupTableData(["#ff0000", "#00ff00"]);
    expect(data).toHaveLength(GROUP_TABLE_WIDTH * 3 * 4);
    expect(data[0]).toBeCloseTo(1);
    expect(data[1]).toBeCloseTo(0);
    expect(data[4]).toBeCloseTo(0);
    expect(data[5]).toBeCloseTo(1);
    expect(data[3]).toBe(1);
  });

  it("leaves a Group with no colour transparent so the shader takes the rest colour", () => {
    const data = groupTableData([undefined as unknown as string, "#00ff00"]);
    expect(data[3]).toBe(0);
    expect(data[7]).toBe(1);
  });
});

describe("countLinksPerNode", () => {
  it("counts the links each node is at the end of, by id or node object", () => {
    const counts = countLinksPerNode([
      { source: "hub", target: "a" },
      { source: { id: "hub" }, target: "b" },
      { source: "a", target: "b" },
    ]);
    expect(counts.get("hub")).toBe(2);
    expect(counts.get("a")).toBe(2);
    expect(counts.get("b")).toBe(2);
  });

  it("counts a link to itself once", () => {
    expect(countLinksPerNode([{ source: "x", target: "x" }]).get("x")).toBe(1);
  });
});

describe("focus", () => {
  afterEach(() => publishEdgeFocus(null));

  it("flags the focused regions in the table's second row", () => {
    const data = groupTableData(["#ff0000", "#00ff00", "#0000ff"], new Set([1]));
    const row = GROUP_TABLE_WIDTH * 4;
    expect(data[row]).toBe(0);
    expect(data[row + 4]).toBe(1);
    expect(data[row + 8]).toBe(0);
  });

  it("flags nothing with no focus", () => {
    const data = groupTableData(["#ff0000"]);
    expect(data.slice(GROUP_TABLE_WIDTH * 4).every((value) => value === 0)).toBe(true);
  });

  it("publishes a focus by its regions, and says nothing when they are the same", () => {
    publishEdgeFocus(new Set([2, 5]));
    const first = useEdgeGroupStore.getState().focus;
    expect([...first!]).toEqual([2, 5]);
    publishEdgeFocus(new Set([5, 2]));
    expect(useEdgeGroupStore.getState().focus).toBe(first);
    publishEdgeFocus(new Set());
    expect(useEdgeGroupStore.getState().focus).toBeNull();
  });
});

describe("groupTableData centroids", () => {
  it("writes each Group's centre in the table's third row", () => {
    const centroids = new Float32Array(GROUP_TABLE_WIDTH * 4);
    centroids.set([1, 2, 3, 1], 4);
    const data = groupTableData(["#ff0000", "#00ff00"], null, centroids);
    const row = GROUP_TABLE_WIDTH * 2 * 4;
    expect(Array.from(data.slice(row + 4, row + 8))).toEqual([1, 2, 3, 1]);
    expect(data[row + 3]).toBe(0);
  });
});

describe("GroupCentroids", () => {
  /** A pool of nodes at these positions, one slot each, in order. */
  const poolOf = (ids: string[], positions: number[][]) => {
    const positionData = new Float32Array(Math.max(ids.length, 4) * 4);
    positions.forEach((position, slot) => positionData.set([...position, 1], slot * 4));
    return {
      capacity: 16,
      generation: 0,
      positionData,
      getHighWaterMark: () => ids.length,
      getSlot: (id: string) => (ids.includes(id) ? ids.indexOf(id) : undefined),
    };
  };

  it("puts each Group's centre at the mean of its members' positions", () => {
    const pool = poolOf(["a", "b", "c", "d"], [[0, 0, 0], [2, 4, 6], [10, 10, 10], [20, 0, 0]]);
    const groups = { regionByNode: new Map([["a", 0], ["b", 0], ["c", 1]]), colors: [] };
    const centroids = new GroupCentroids();
    expect(centroids.update(pool, groups)).toBe(true);
    expect(Array.from(centroids.data.slice(0, 4))).toEqual([1, 2, 3, 1]);
    expect(Array.from(centroids.data.slice(4, 8))).toEqual([10, 10, 10, 1]);
    // A Group with no members has no centre.
    expect(centroids.data[8 + 3]).toBe(0);
  });

  it("follows the nodes as they move", () => {
    const pool = poolOf(["a", "b"], [[0, 0, 0], [2, 0, 0]]);
    const groups = { regionByNode: new Map([["a", 0], ["b", 0]]), colors: [] };
    const centroids = new GroupCentroids();
    centroids.update(pool, groups);
    expect(centroids.data[0]).toBe(1);
    pool.positionData.set([10, 0, 0, 1], 4);
    expect(centroids.update(pool, groups)).toBe(true);
    expect(centroids.data[0]).toBe(5);
  });

  it("says nothing changed when the nodes did not move", () => {
    const pool = poolOf(["a"], [[1, 1, 1]]);
    const groups = { regionByNode: new Map([["a", 0]]), colors: [] };
    const centroids = new GroupCentroids();
    centroids.update(pool, groups);
    expect(centroids.update(pool, groups)).toBe(false);
  });

  it("finds the members again when the Groups change, and clears when they go", () => {
    const pool = poolOf(["a", "b"], [[0, 0, 0], [4, 0, 0]]);
    const centroids = new GroupCentroids();
    centroids.update(pool, { regionByNode: new Map([["a", 0], ["b", 1]]), colors: [] });
    expect(centroids.data[4]).toBe(4);
    centroids.update(pool, { regionByNode: new Map([["a", 0], ["b", 0]]), colors: [] });
    expect(centroids.data[0]).toBe(2);
    expect(centroids.data[4 + 3]).toBe(0);
    expect(centroids.update(pool, null)).toBe(true);
    expect(centroids.data.every((value) => value === 0)).toBe(true);
  });

  it("leaves out a node the pool does not draw", () => {
    const pool = poolOf(["a"], [[6, 0, 0]]);
    const centroids = new GroupCentroids();
    centroids.update(pool, { regionByNode: new Map([["a", 0], ["gone", 0]]), colors: [] });
    expect(centroids.data[0]).toBe(6);
  });
});
