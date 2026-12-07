import { describe, expect, it } from "vitest";

import { algorithmGraphOf } from "./groupingAlgorithmResults";
import { groupingAlgorithmTasks, pruneLevels, type AlgorithmTaskInput } from "./groupingAlgorithmTasks";
import type { GroupingGraphInput } from "./groupingGraphInput";

import type { GroupingAlgorithm } from "@/entities/query/model/grouping";

const output = (algorithm: GroupingAlgorithm, order: number, pairs: Array<[number, number]>) =>
  groupingAlgorithmTasks.runGroupingAlgorithm({ algorithm, order, links: Int32Array.from(pairs.flat()) });

const run = (algorithm: GroupingAlgorithm, order: number, pairs: Array<[number, number]>): number[] =>
  Array.from(output(algorithm, order, pairs).clusters);

/** Nodes that share a value, as sets of indices, whatever the numbering. */
const partition = (values: readonly number[]): number[][] => {
  const byValue = new Map<number, number[]>();
  values.forEach((value, index) => byValue.set(value, [...(byValue.get(value) ?? []), index]));
  return [...byValue.values()].sort((a, b) => a[0]! - b[0]!);
};

/** A seeded PRNG for the random graphs below. */
const seeded = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const randomPairs = (order: number, size: number, seed: number): Array<[number, number]> => {
  const random = seeded(seed);
  return Array.from({ length: size }, () => [Math.floor(random() * order), Math.floor(random() * order)]);
};

/** Core numbers the slow, obvious way: peel every node under k, for k = 1, 2, ... */
const referenceCores = (order: number, pairs: Array<[number, number]>): number[] => {
  const neighbours = Array.from({ length: order }, () => new Set<number>());
  for (const [a, b] of pairs) {
    if (a === b) continue;
    neighbours[a]!.add(b);
    neighbours[b]!.add(a);
  }
  const core = new Array<number>(order).fill(0);
  const alive = new Set(Array.from({ length: order }, (_, index) => index));
  for (let k = 1; alive.size > 0; k += 1) {
    let peeled = true;
    while (peeled) {
      peeled = false;
      for (const node of [...alive]) {
        const degree = [...neighbours[node]!].filter((other) => alive.has(other)).length;
        if (degree < k) {
          alive.delete(node);
          peeled = true;
        }
      }
    }
    for (const node of alive) core[node] = k;
  }
  return core;
};

describe("connected components", () => {
  it("puts linked nodes in one piece, whatever the links' direction, and a node with no links alone", () => {
    const values = run("components", 6, [
      [0, 1],
      [2, 1],
      [3, 4],
    ]);
    expect(partition(values)).toEqual([[0, 1, 2], [3, 4], [5]]);
  });

  it("ignores self-links, repeated links and links to nodes it does not have", () => {
    const values = run("components", 3, [
      [0, 0],
      [0, 1],
      [1, 0],
      [0, 1],
      [2, 7],
    ]);
    expect(partition(values)).toEqual([[0, 1], [2]]);
  });
});

describe("k-core", () => {
  it("gives each node its core number: a clique of four is core 3, a triangle core 2, a tail core 1, a lone node 0", () => {
    // 0-3 a clique, 4-6 a triangle hanging off 3, 7-8 a tail off 0, 9 alone.
    const pairs: Array<[number, number]> = [
      [0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3],
      [4, 5], [5, 6], [6, 4], [3, 4],
      [0, 7], [7, 8],
    ];
    expect(run("k-core", 10, pairs)).toEqual([3, 3, 3, 3, 2, 2, 2, 1, 1, 0]);
  });

  it("agrees with peeling by hand on random graphs, links repeated and self-links included", () => {
    for (const [order, size, seed] of [
      [40, 60, 1],
      [60, 200, 2],
      [80, 400, 3],
      [30, 300, 4],
    ] as const) {
      const pairs = randomPairs(order, size, seed);
      expect(run("k-core", order, pairs), `seed ${seed}`).toEqual(referenceCores(order, pairs));
    }
  });
});

describe("louvain", () => {
  // Two cliques of five joined by one link.
  const twoCliques: Array<[number, number]> = [];
  for (const offset of [0, 5]) {
    for (let a = 0; a < 5; a += 1) for (let b = a + 1; b < 5; b += 1) twoCliques.push([offset + a, offset + b]);
  }
  twoCliques.push([4, 5]);

  it("finds the two cliques", () => {
    expect(partition(run("louvain", 10, twoCliques))).toEqual([
      [0, 1, 2, 3, 4],
      [5, 6, 7, 8, 9],
    ]);
  });

  it("is seeded: the same graph splits the same way every time", () => {
    const pairs = randomPairs(300, 900, 7);
    const first = run("louvain", 300, pairs);
    for (let attempt = 0; attempt < 3; attempt += 1) expect(run("louvain", 300, pairs)).toEqual(first);
    expect(new Set(first).size).toBeGreaterThan(1);
  });

  it("gives each node of a graph with no links its own cluster, and an empty graph nothing", () => {
    expect(partition(run("louvain", 3, []))).toEqual([[0], [1], [2]]);
    expect(run("louvain", 0, [])).toEqual([]);
    expect(run("components", 0, [])).toEqual([]);
    expect(run("k-core", 0, [])).toEqual([]);
  });
});

/** How many Groups a partition has. */
const groupsOf = (values: ArrayLike<number>): number => new Set(Array.from(values)).size;

/**
 * Cliques of `size` nodes, `per` of them to a cluster; the cliques of a cluster joined by two links
 * each pair, the clusters by one link: Louvain finds the cliques first and the clusters after.
 */
const plantedCliques = (clusters: number, per: number, size: number) => {
  const pairs: Array<[number, number]> = [];
  const start = Array.from({ length: clusters * per }, (_, clique) => clique * size);
  for (const base of start) {
    for (let a = 0; a < size; a += 1) for (let b = a + 1; b < size; b += 1) pairs.push([base + a, base + b]);
  }
  for (let cluster = 0; cluster < clusters; cluster += 1) {
    for (let i = 0; i < per; i += 1) {
      for (let j = i + 1; j < per; j += 1) {
        pairs.push([start[cluster * per + i]!, start[cluster * per + j]! + 1]);
        pairs.push([start[cluster * per + i]! + 2, start[cluster * per + j]! + 3]);
      }
    }
  }
  for (let cluster = 0; cluster + 1 < clusters; cluster += 1) {
    pairs.push([start[cluster * per]!, start[(cluster + 1) * per]!]);
  }
  return { order: clusters * per * size, pairs };
};

describe("louvain's dendrogram levels", () => {
  const planted = plantedCliques(4, 4, 5);
  const levelsOf = () => output("louvain", planted.order, planted.pairs);

  it("ends on the partition the clusters are made from, with the finer levels before it", () => {
    const { clusters, levels } = levelsOf();
    expect(levels.length).toBeGreaterThan(1);
    expect(levels.at(-1)).toEqual(clusters);
    // The 16 cliques, then the 4 clusters of them.
    expect(levels.map(groupsOf)).toEqual([16, 4]);
    expect(groupsOf(clusters)).toBe(4);
  });

  it("nests each level in the next coarser one: a finer Group lies wholly in one coarser Group", () => {
    const { levels } = levelsOf();
    for (let at = 0; at + 1 < levels.length; at += 1) {
      const finer = levels[at]!;
      const coarser = levels[at + 1]!;
      const parentOf = new Map<number, number>();
      finer.forEach((group, node) => {
        expect(parentOf.get(group) ?? coarser[node]).toBe(coarser[node]);
        parentOf.set(group, coarser[node]!);
      });
    }
  });

  it("leaves out the level of every node alone, and keeps each level 25 percent finer than the one after", () => {
    for (const [order, size, seed] of [
      [300, 900, 7],
      [1000, 3000, 1],
      [3000, 6000, 2],
    ] as const) {
      const { levels } = output("louvain", order, randomPairs(order, size, seed));
      expect(levels.length, `seed ${seed}`).toBeGreaterThan(0);
      expect(groupsOf(levels[0]!), `seed ${seed}`).toBeLessThan(order);
      for (let at = 0; at + 1 < levels.length; at += 1) {
        expect(groupsOf(levels[at]!), `seed ${seed}, level ${at}`).toBeGreaterThanOrEqual(1.25 * groupsOf(levels[at + 1]!));
      }
    }
  });

  it("gives each level as one number per node, in the node order", () => {
    const { levels } = levelsOf();
    for (const level of levels) {
      expect(level).toBeInstanceOf(Int32Array);
      expect(level).toHaveLength(planted.order);
    }
    // The first clique's five nodes share a Group on the finest level, and not with the second clique's.
    const finest = levels[0]!;
    expect(groupsOf(finest.slice(0, 5))).toBe(1);
    expect(finest[0]).not.toBe(finest[5]);
  });

  it("is the same graph, the same levels, run to run", () => {
    const first = levelsOf();
    for (let attempt = 0; attempt < 3; attempt += 1) expect(levelsOf()).toEqual(first);
    const random = randomPairs(300, 900, 7);
    expect(output("louvain", 300, random)).toEqual(output("louvain", 300, random));
  });

  it("keeps one level for a graph that splits only once", () => {
    // Two cliques of five joined by one link.
    const { levels, clusters } = output("louvain", 10, [
      [0, 1], [0, 2], [0, 3], [0, 4], [1, 2], [1, 3], [1, 4], [2, 3], [2, 4], [3, 4],
      [5, 6], [5, 7], [5, 8], [5, 9], [6, 7], [6, 8], [6, 9], [7, 8], [7, 9], [8, 9],
      [4, 5],
    ]);
    expect(levels).toEqual([clusters]);
  });

  it("has no levels for a graph with no links, nor for components and k-core", () => {
    expect(output("louvain", 3, []).levels).toEqual([]);
    expect(output("louvain", 0, []).levels).toEqual([]);
    expect(output("components", planted.order, planted.pairs).levels).toEqual([]);
    expect(output("k-core", planted.order, planted.pairs).levels).toEqual([]);
  });
});

describe("pruneLevels", () => {
  /** A level of 12 nodes in `groups` Groups. */
  const level = (groups: number) => Array.from({ length: 12 }, (_, node) => node % groups);
  const counts = (levels: readonly Int32Array[]) => levels.map(groupsOf);

  it("always keeps the coarsest level, and drops a finer one with under 25 percent more Groups than the one kept", () => {
    // Finest first. From the coarsest: 2 kept; 4 kept; 5 is exactly 25 percent over 4, kept; 6 is
    // under 25 percent over 5, dropped; 9 kept; 10 is under 25 percent over 9, dropped.
    expect(counts(pruneLevels([10, 9, 6, 5, 4, 2].map(level)))).toEqual([9, 5, 4, 2]);
  });

  it("measures a level against the coarser level kept, not against one dropped", () => {
    // 9 is under 25 percent over 8 and drops; 10 is exactly 25 percent over 8, though under 25 percent over the 9.
    expect(counts(pruneLevels([10, 9, 8].map(level)))).toEqual([10, 8]);
  });

  it("keeps a single level, and nothing for no levels", () => {
    expect(counts(pruneLevels([level(3)]))).toEqual([3]);
    expect(pruneLevels([])).toEqual([]);
  });

  it("returns Int32Arrays parallel to the input, copied, whatever array type came in", () => {
    const wide = Uint16Array.from(level(4));
    const [kept] = pruneLevels([wide]);
    expect(kept).toBeInstanceOf(Int32Array);
    expect(Array.from(kept!)).toEqual(Array.from(wide));
    wide[0] = 99;
    expect(kept![0]).toBe(0);
  });

  it("counts Groups by distinct values, not by the largest", () => {
    // Labels need not be 0..n-1: [7, 7, 9, 9, 40, 40] is three Groups; against 2 Groups it is kept (3 >= 2.5).
    expect(counts(pruneLevels([[7, 7, 9, 9, 40, 40], [1, 1, 1, 2, 2, 2]]))).toEqual([3, 2]);
  });
});

describe("algorithmGraphOf: the graph an algorithm reads", () => {
  const input: GroupingGraphInput = {
    nodes: [{ id: "c" }, { id: "a" }, { id: "b" }, { id: "d" }],
    links: [
      { source: "c", target: "a" },
      { source: "a", target: "c" },
      { source: "b", target: "b" },
      { source: "b", target: "a" },
      { source: "d", target: "gone" },
    ],
  };

  it("sorts nodes by id and keeps each linked pair once, lower index first, without self-links", () => {
    const graph = algorithmGraphOf(input, null);
    expect(graph.nodes).toEqual(["a", "b", "c", "d"]);
    expect(Array.from(graph.links)).toEqual([0, 1, 0, 2]);
  });

  it("is the same graph whatever order the nodes and links came in, so a result is too", () => {
    const shuffled: GroupingGraphInput = { nodes: [...input.nodes].reverse(), links: [...input.links].reverse() };
    const a = algorithmGraphOf(input, null);
    const b = algorithmGraphOf(shuffled, null);
    expect(b.nodes).toEqual(a.nodes);
    expect(Array.from(b.links)).toEqual(Array.from(a.links));
  });

  it("keeps only the scope's nodes and the links between them", () => {
    const graph = algorithmGraphOf(input, new Set(["a", "c", "d"]));
    expect(graph.nodes).toEqual(["a", "c", "d"]);
    expect(Array.from(graph.links)).toEqual([0, 1]);
  });

  it("crosses as numbers only, so the Worker gets no ids", () => {
    const graph = algorithmGraphOf(input, null);
    const task: AlgorithmTaskInput = { algorithm: "components", order: graph.nodes.length, links: graph.links };
    expect(Object.values(task).every((value) => typeof value !== "object" || value instanceof Int32Array)).toBe(true);
  });
});
