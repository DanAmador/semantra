import { describe, expect, it } from "vitest";

import { applyEffectors } from "./effectorResolvers";
import type { ResolvedTargets } from "./sourceResolvers";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import {
  andEffector,
  byId,
  filter,
  neighbors,
  notEffector,
  orEffector,
} from "@/entities/query/model/derivedQuery";


// Directed chain a→b→c plus an isolated node x.
const seedBrain = () => {
  const brain = createGraphologyBrain();
  for (const id of ["a", "b", "c", "x"]) {
    brain.mutate.addNode(id, { id, label: id, type: "Node", active: true });
  }
  brain.mutate.addEdge("e-ab", "a", "b", {
    id: "e-ab",
    source: "a",
    target: "b",
    type: "link",
    active: true,
  });
  brain.mutate.addEdge("e-bc", "b", "c", {
    id: "e-bc",
    source: "b",
    target: "c",
    type: "link",
    active: true,
  });
  return brain;
};

const targets = (nodes: string[]): ResolvedTargets => ({
  nodes: new Set(nodes),
  edges: new Set(),
});

const sorted = (set: Set<string>) => [...set].sort();

describe("applyEffectors", () => {
  it("returns the base set unchanged when there are no effectors", () => {
    const brain = seedBrain();
    const result = applyEffectors(brain, targets(["a"]), []);
    expect(sorted(result.nodes)).toEqual(["a"]);
  });

  it("expands neighbors at depth 1 (direction both)", () => {
    const brain = seedBrain();
    const result = applyEffectors(brain, targets(["b"]), [neighbors(1, "both")]);
    expect(sorted(result.nodes)).toEqual(["a", "b", "c"]);
  });

  it("expands neighbors at depth 2 across multiple hops", () => {
    const brain = seedBrain();
    const result = applyEffectors(brain, targets(["a"]), [neighbors(2, "both")]);
    expect(sorted(result.nodes)).toEqual(["a", "b", "c"]);
  });

  it("respects out direction (follows edges forward only)", () => {
    const brain = seedBrain();
    const result = applyEffectors(brain, targets(["a"]), [neighbors(1, "out")]);
    expect(sorted(result.nodes)).toEqual(["a", "b"]);
  });

  it("respects in direction (follows edges backward only)", () => {
    const brain = seedBrain();
    const result = applyEffectors(brain, targets(["c"]), [neighbors(1, "in")]);
    expect(sorted(result.nodes)).toEqual(["b", "c"]);
  });

  it("is a no-op for an isolated node", () => {
    const brain = seedBrain();
    const result = applyEffectors(brain, targets(["x"]), [neighbors(1, "both")]);
    expect(sorted(result.nodes)).toEqual(["x"]);
  });

  it("returns the seeds unchanged at depth 0", () => {
    const brain = seedBrain();
    const result = applyEffectors(brain, targets(["a"]), [neighbors(0, "both")]);
    expect(sorted(result.nodes)).toEqual(["a"]);
  });

  it("passes edges through untouched", () => {
    const brain = seedBrain();
    const base: ResolvedTargets = { nodes: new Set(["b"]), edges: new Set(["e-ab"]) };
    const result = applyEffectors(brain, base, [neighbors(1, "both")]);
    expect(sorted(result.edges)).toEqual(["e-ab"]);
  });

  it("filters the running set by attribute equality", () => {
    const brain = seedBrain();
    brain.mutate.updateNode("b", { label: "keep" });
    const result = applyEffectors(brain, targets(["a", "b", "c"]), [
      filter("label", "=", "keep"),
    ]);
    expect(sorted(result.nodes)).toEqual(["b"]);
  });

  it("not removes a nested source from the running set", () => {
    const brain = seedBrain();
    const result = applyEffectors(brain, targets(["a", "b", "c"]), [
      notEffector(byId(["b"])),
    ]);
    expect(sorted(result.nodes)).toEqual(["a", "c"]);
  });

  it("and intersects the running set with a nested source", () => {
    const brain = seedBrain();
    const result = applyEffectors(brain, targets(["a", "b", "c"]), [
      andEffector(byId(["b", "c", "x"])),
    ]);
    expect(sorted(result.nodes)).toEqual(["b", "c"]);
  });

  it("or unions a nested source into the running set", () => {
    const brain = seedBrain();
    const result = applyEffectors(brain, targets(["a"]), [
      orEffector(byId(["x"])),
    ]);
    expect(sorted(result.nodes)).toEqual(["a", "x"]);
  });

  it("set-op effectors reference the running pipeline set, not the base source", () => {
    const brain = seedBrain();
    // Expand a→b→c, then intersect with kind:Node minus c via two effectors.
    const result = applyEffectors(brain, targets(["a"]), [
      neighbors(2, "both"),
      notEffector(byId(["c"])),
    ]);
    expect(sorted(result.nodes)).toEqual(["a", "b"]);
  });

  it("composes effectors in author order", () => {
    const brain = seedBrain();
    // not(b) first prunes b, so the subsequent neighbors expansion from {a}
    // still reaches b again (expansion is over the brain, not the pruned set).
    const pruneThenExpand = applyEffectors(brain, targets(["a", "b"]), [
      notEffector(byId(["b"])),
      neighbors(1, "out"),
    ]);
    expect(sorted(pruneThenExpand.nodes)).toEqual(["a", "b"]);

    // Reverse order: expand first (a→b), then prune b.
    const expandThenPrune = applyEffectors(brain, targets(["a"]), [
      neighbors(1, "out"),
      notEffector(byId(["b"])),
    ]);
    expect(sorted(expandThenPrune.nodes)).toEqual(["a"]);
  });
});
