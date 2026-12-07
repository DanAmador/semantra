/**
 * Proof of reproducibility for the seeded fixture builders (GR15).
 *
 * `clusteredBrain`/`ladderBrain`/`completeBrain` must be deterministic given
 * their inputs — no `Math.random`/`Date.now` anywhere. We compare graphs via
 * `brain.exportGraph({ includeInactive: true })` (every fixture node/edge is
 * built `active: true`, so this is equivalent to exporting everything) and
 * assert node/edge shape is byte-identical across repeated builds.
 */
import { describe, expect, it } from "vitest";

import { clusteredBrain, completeBrain, ladderBrain, mulberry32 } from "./fixtures";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";

const snapshot = (brain: GraphologyBrain) => {
  const { nodes, links } = brain.exportGraph({ includeInactive: true });
  return {
    nodes: nodes.map((n) => n.id).sort(),
    edges: links
      .map((l) => `${l.source}->${l.target}`)
      .sort(),
  };
};

describe("mulberry32", () => {
  it("is a pure function of its seed (repeated calls reproduce the sequence)", () => {
    const a = mulberry32(7);
    const b = mulberry32(7);
    const seqA = Array.from({ length: 5 }, () => a());
    const seqB = Array.from({ length: 5 }, () => b());
    expect(seqB).toEqual(seqA);
  });
});

describe("clusteredBrain", () => {
  it("is reproducible: same seed + opts produce an identical graph", () => {
    const opts = { clusters: 3, size: 12, order: 10 };
    const brainA = clusteredBrain(42, opts);
    const brainB = clusteredBrain(42, opts);
    expect(snapshot(brainB)).toEqual(snapshot(brainA));
  });

  it("different seeds produce different graphs", () => {
    const opts = { clusters: 3, size: 12, order: 10 };
    const brainA = clusteredBrain(1, opts);
    const brainB = clusteredBrain(2, opts);
    expect(snapshot(brainB)).not.toEqual(snapshot(brainA));
  });
});

describe("ladderBrain", () => {
  it("is reproducible and has the expected node/edge counts for n=4", () => {
    const n = 4;
    const brainA = ladderBrain(n);
    const brainB = ladderBrain(n);
    expect(snapshot(brainB)).toEqual(snapshot(brainA));

    const { nodes, links } = brainA.exportGraph({ includeInactive: true });
    // order = 2n (two rails of n), size = (n-1) + (n-1) + n rungs = 3n - 2.
    expect(nodes).toHaveLength(2 * n);
    expect(links).toHaveLength(3 * n - 2);
  });
});

describe("completeBrain", () => {
  it("is reproducible and has the expected node/edge counts for n=5", () => {
    const n = 5;
    const brainA = completeBrain(n);
    const brainB = completeBrain(n);
    expect(snapshot(brainB)).toEqual(snapshot(brainA));

    const { nodes, links } = brainA.exportGraph({ includeInactive: true });
    // Complete graph on n nodes: n nodes, n*(n-1)/2 undirected pairs — the
    // mapping collapses each pair to one directed fixture edge.
    expect(nodes).toHaveLength(n);
    expect(links).toHaveLength((n * (n - 1)) / 2);
  });
});
