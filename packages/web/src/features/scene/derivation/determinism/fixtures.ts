/**
 * Seeded, deterministic graph fixtures for the determinism test suite: wraps
 * `graphology-generators` behind `createGraphologyBrain()`. Randomness only
 * comes from the caller-supplied seed via {@link mulberry32}, never Math.random.
 */
import Graph, { UndirectedGraph } from "graphology";
import complete from "graphology-generators/classic/complete";
import ladder from "graphology-generators/classic/ladder";
import clusters from "graphology-generators/random/clusters";

import { mulberry32 } from "./interactionOps";

import {
  createGraphologyBrain,
  type BrainLinkAttributes,
  type BrainNodeAttributes,
  type GraphologyBrain,
} from "@/entities/brain/model/graphologyBrain";

// Reuse the harness's seeded PRNG (interactionOps.ts) instead of a second copy.
export { mulberry32 };

const nodeAttrs = (id: string): BrainNodeAttributes =>
  ({ id, label: id, type: "Node", active: true } as unknown as BrainNodeAttributes);

const edgeAttrs = (id: string, source: string, target: string): BrainLinkAttributes =>
  ({
    id,
    source,
    target,
    type: "link",
    active: true,
  } as unknown as BrainLinkAttributes);

/** Map a raw generated `graphology` graph's nodes/edges into a fresh brain. */
const brainFromGeneratedGraph = (generated: Graph): GraphologyBrain => {
  const brain = createGraphologyBrain();
  generated.forEachNode((id) => {
    brain.mutate.addNode(String(id), nodeAttrs(String(id)));
  });
  generated.forEachEdge((_key, _attrs, source, target) => {
    const s = String(source);
    const t = String(target);
    const edgeId = `e:${s}->${t}`;
    if (!brain.graph.hasEdge(edgeId)) {
      brain.mutate.addEdge(edgeId, s, t, edgeAttrs(edgeId, s, t));
    }
  });
  return brain;
};

export interface ClusteredBrainOptions {
  clusters: number;
  size: number;
  /** Number of nodes (`order` in graphology-generators terms). */
  order?: number;
  clusterDensity?: number;
}

/**
 * Seeded random-clusters brain. Two calls with the same `seed` and `opts`
 * produce an identical graph — the seeded rng (mulberry32) is the only
 * randomness source, injected via the generator's real `rng` option.
 */
export const clusteredBrain = (
  seed: number,
  opts: ClusteredBrainOptions
): GraphologyBrain => {
  const rng = mulberry32(seed);
  // The generator does `'clusterDensity' in options ? ... : 0.5` — an explicit
  // `clusterDensity: undefined` key would short-circuit that default and throw,
  // so the key is only included when a value was actually supplied.
  const generated = clusters(Graph, {
    order: opts.order ?? opts.size * 2,
    size: opts.size,
    clusters: opts.clusters,
    rng,
    ...(opts.clusterDensity !== undefined ? { clusterDensity: opts.clusterDensity } : {}),
  });
  return brainFromGeneratedGraph(generated);
};

/**
 * Deterministic ladder graph of length `n` (order = 2n): two rails of `n`
 * nodes each, connected by `n` rungs. No rng involved — construction is
 * purely a function of `n`.
 */
export const ladderBrain = (n: number): GraphologyBrain => {
  const generated = ladder(Graph, n);
  return brainFromGeneratedGraph(generated);
};

/**
 * Deterministic complete graph on `n` nodes. Uses `UndirectedGraph`, not the
 * default mixed `Graph` — the generator special-cases `type !== 'directed'` to
 * add both an undirected and a directed edge per pair, which would triple-count.
 */
export const completeBrain = (n: number): GraphologyBrain => {
  const generated = complete(UndirectedGraph, n);
  return brainFromGeneratedGraph(generated);
};
