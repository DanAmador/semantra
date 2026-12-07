import { UndirectedGraph } from "graphology";
import louvain from "graphology-communities-louvain";

import type { GroupingAlgorithm } from "@/entities/query/model/grouping";
import { assertNever } from "@/shared/lib/assertNever";

/**
 * The Grouping algorithms (#126) as plain data in, plain data out, for the grouping Worker
 * (`groupingAlgorithms.worker.ts`). Pure: the Worker imports it, so nothing here may touch a
 * store, the DOM or React, and the model import above is a type only.
 *
 * A graph crosses as numbers: node `i` is the i-th of the caller's node list, and each link is
 * a pair of those indices. The answer is one number per node, in that order: its cluster
 * (`louvain`, `components`) or its core number (`k-core`); Louvain also answers the levels of its
 * dendrogram, so a Group can fold into its hub one level at a time (#044). Links count once
 * whatever their direction or how many join the same two nodes, and a link to itself counts for
 * nothing, as the brain's own Louvain reads them (`toSimple(toUndirected(graph))`).
 *
 * Louvain runs on graphology (`graphology-communities-louvain`, as the brain's does). Components
 * and k-core are one linear pass each over the links, written here on typed arrays: the
 * graphology packages for them are CommonJS that nothing else in the app imports, so the dev
 * server would bundle them only when the Worker first asked, and reload the page to do it.
 */
export interface AlgorithmTaskInput {
  algorithm: GroupingAlgorithm;
  /** How many nodes. */
  order: number;
  /** Links as index pairs, flattened: `[source0, target0, source1, target1, ...]`. */
  links: Int32Array;
}

/** What an algorithm answers: one number per node, and, for Louvain, the dendrogram's kept levels. */
export interface AlgorithmTaskOutput {
  /** Each node's cluster (`louvain`, `components`) or core number (`k-core`). */
  clusters: Int32Array;
  /**
   * Louvain's dendrogram pruned to the levels worth folding to (`pruneLevels`), finest first;
   * the last is the partition `clusters` is made from. Each is parallel to the node order. Empty
   * for the other algorithms, and for a graph with no links.
   */
  levels: Int32Array[];
}

/**
 * A finer level of the dendrogram is kept only when it has at least this many times the Groups
 * of the coarser level kept before it: 25 percent more Groups. Levels closer than that read as
 * one step, and each press of a fold should be a visible one.
 */
const LEVEL_MIN_GROWTH = 1.25;

/** Seed for Louvain's random choices: the same graph always gives the same clusters. */
const LOUVAIN_SEED = 0x9e3779b9;

/** A seeded PRNG (mulberry32), as the brain's own Louvain uses; never `Math.random` here. */
const mulberry32 = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** Each linked pair once, lower index first, sorted; self-links and pairs out of range left out. */
const simplePairs = (order: number, links: Int32Array): Int32Array => {
  // Each pair packed into one number (exact up to about 90 million nodes), so a numeric sort
  // orders and dedupes them.
  const packed: number[] = [];
  for (let at = 0; at + 1 < links.length; at += 2) {
    const a = links[at]!;
    const b = links[at + 1]!;
    if (a === b || a < 0 || b < 0 || a >= order || b >= order) continue;
    packed.push(a < b ? a * order + b : b * order + a);
  }
  const sorted = Float64Array.from(packed).sort();
  const pairs: number[] = [];
  for (let at = 0; at < sorted.length; at += 1) {
    const pair = sorted[at]!;
    if (at > 0 && pair === sorted[at - 1]) continue;
    pairs.push(Math.floor(pair / order), pair % order);
  }
  return Int32Array.from(pairs);
};

/** Each node's neighbours: `adjacent[start[i]]` up to, not including, `adjacent[start[i + 1]]`. */
const neighboursOf = (order: number, pairs: Int32Array): { start: Int32Array; adjacent: Int32Array } => {
  const start = new Int32Array(order + 1);
  for (const node of pairs) start[node + 1] = start[node + 1]! + 1;
  for (let node = 0; node < order; node += 1) start[node + 1] = start[node + 1]! + start[node]!;
  const next = start.slice(0, order);
  const adjacent = new Int32Array(pairs.length);
  for (let at = 0; at < pairs.length; at += 2) {
    const a = pairs[at]!;
    const b = pairs[at + 1]!;
    adjacent[next[a]!] = b;
    next[a] = next[a]! + 1;
    adjacent[next[b]!] = a;
    next[b] = next[b]! + 1;
  }
  return { start, adjacent };
};

/** How many distinct values a level holds: its Groups. */
const groupsIn = (level: ArrayLike<number>): number => {
  const seen = new Set<number>();
  for (let node = 0; node < level.length; node += 1) seen.add(level[node]!);
  return seen.size;
};

/**
 * The levels of Louvain's dendrogram worth keeping. They come finest first from index 1 up (index
 * 0 is every node alone, never a level). The coarsest is always kept; walking finer, a level is
 * kept only if it has at least `LEVEL_MIN_GROWTH` times the Groups of the coarser level kept
 * last. Returns the kept ones as `Int32Array`s, finest first.
 */
export const pruneLevels = (levels: readonly ArrayLike<number>[]): Int32Array[] => {
  const kept: Int32Array[] = [];
  let coarser = 0;
  for (let at = levels.length - 1; at >= 0; at -= 1) {
    const level = levels[at]!;
    const groups = groupsIn(level);
    if (kept.length > 0 && groups < LEVEL_MIN_GROWTH * coarser) continue;
    kept.push(Int32Array.from(level));
    coarser = groups;
  }
  return kept.reverse();
};

/**
 * Louvain's clusters, each node's cluster index, seeded so a graph always splits the same way,
 * and the kept levels of its dendrogram. The dendrogram is null on a graph with no links.
 */
const louvainOutput = (order: number, pairs: Int32Array): AlgorithmTaskOutput => {
  const graph = new UndirectedGraph();
  for (let node = 0; node < order; node += 1) graph.addNode(String(node));
  for (let at = 0; at < pairs.length; at += 2) graph.addEdge(String(pairs[at]), String(pairs[at + 1]));
  const { communities, dendrogram } = louvain.detailed(graph, { rng: mulberry32(LOUVAIN_SEED) });
  const clusters = Int32Array.from({ length: order }, (_, node) => communities[String(node)] ?? -1);
  // Index 0 of the dendrogram is every node alone; node `i` of a level is the i-th node added above.
  return { clusters, levels: dendrogram ? pruneLevels(dendrogram.slice(1)) : [] };
};

/**
 * Connected components (union-find): each node's piece, the pieces numbered in the order of
 * their lowest node.
 */
const componentClusters = (order: number, pairs: Int32Array): Int32Array => {
  const parent = Int32Array.from({ length: order }, (_, node) => node);
  const root = (node: number): number => {
    let current = node;
    while (parent[current] !== current) {
      parent[current] = parent[parent[current]!]!;
      current = parent[current]!;
    }
    return current;
  };
  for (let at = 0; at < pairs.length; at += 2) {
    const a = root(pairs[at]!);
    const b = root(pairs[at + 1]!);
    // The lower node stays the root, so a piece's root is its lowest node.
    if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
  }
  const piece = new Int32Array(order);
  const numberOf = new Map<number, number>();
  for (let node = 0; node < order; node += 1) {
    const top = root(node);
    let number = numberOf.get(top);
    if (number === undefined) {
      number = numberOf.size;
      numberOf.set(top, number);
    }
    piece[node] = number;
  }
  return piece;
};

/**
 * Each node's core number: the largest k such that it belongs to a part of the graph where
 * every node has at least k links inside that part. A node with no links has 0. Batagelj and
 * Zaversnik's peeling ("An O(m) Algorithm for Cores Decomposition of Networks", 2003): take the
 * nodes lowest degree first; each lowers its higher-degree neighbours' degree by one.
 */
const coreNumbers = (order: number, pairs: Int32Array): Int32Array => {
  const { start, adjacent } = neighboursOf(order, pairs);
  const degree = Int32Array.from({ length: order }, (_, node) => start[node + 1]! - start[node]!);
  let maxDegree = 0;
  for (const value of degree) if (value > maxDegree) maxDegree = value;
  // The nodes sorted by degree (`sorted`), each node's place in it (`place`), and where each
  // degree's run begins (`runStart`).
  const runStart = new Int32Array(maxDegree + 1);
  for (const value of degree) runStart[value] = runStart[value]! + 1;
  for (let value = 0, begin = 0; value <= maxDegree; value += 1) {
    const count = runStart[value]!;
    runStart[value] = begin;
    begin += count;
  }
  const sorted = new Int32Array(order);
  const place = new Int32Array(order);
  const fill = runStart.slice();
  for (let node = 0; node < order; node += 1) {
    const at = fill[degree[node]!]!;
    fill[degree[node]!] = at + 1;
    place[node] = at;
    sorted[at] = node;
  }
  for (let at = 0; at < order; at += 1) {
    const node = sorted[at]!;
    for (let edge = start[node]!; edge < start[node + 1]!; edge += 1) {
      const other = adjacent[edge]!;
      const otherDegree = degree[other]!;
      if (otherDegree <= degree[node]!) continue;
      // Swap `other` to the front of its degree's run, then start that run one later: `other`
      // now sits at the end of the run one degree lower.
      const front = runStart[otherDegree]!;
      const firstNode = sorted[front]!;
      if (firstNode !== other) {
        sorted[place[other]!] = firstNode;
        place[firstNode] = place[other]!;
        sorted[front] = other;
        place[other] = front;
      }
      runStart[otherDegree] = front + 1;
      degree[other] = otherDegree - 1;
    }
  }
  return degree;
};

export const groupingAlgorithmTasks = {
  // The answer's typed arrays cross the Worker by structured clone: copied, never shared.
  runGroupingAlgorithm: ({ algorithm, order, links }: AlgorithmTaskInput): AlgorithmTaskOutput => {
    const pairs = simplePairs(order, links);
    switch (algorithm) {
      case "louvain":
        return louvainOutput(order, pairs);
      case "components":
        return { clusters: componentClusters(order, pairs), levels: [] };
      case "k-core":
        return { clusters: coreNumbers(order, pairs), levels: [] };
      default:
        return assertNever(algorithm);
    }
  },
};
