import { describe, expect, it } from "vitest";

import { applyEffectors, resolveSource, evaluatePipelineCached, clearPipelineCache, registerArrayCacheKey } from "./pipelineResolvers";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import {
  all,
  andEffector,
  byId,
  byKind,
  derive,
  edgePattern,
  filter,
  neighbors,
  notEffector,
} from "@/entities/query/model/derivedQuery";
import { semanticQueryDescriptor } from "@/entities/query/model/semanticQuery";
import { useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";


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

const sorted = (set: Set<string>) => [...set].sort();

describe("derive (grouped sub-pipeline as a Source)", () => {
  it("resolves a group by folding its effectors over the inner source", () => {
    const brain = seedBrain();
    const result = resolveSource(
      brain,
      derive(byId(["a"]), [neighbors(1, "both")])
    );
    expect(sorted(result.nodes)).toEqual(["a", "b"]);
  });

  it("respects effector parameters inside the group (depth + direction)", () => {
    const brain = seedBrain();
    expect(
      sorted(resolveSource(brain, derive(byId(["a"]), [neighbors(2, "both")])).nodes)
    ).toEqual(["a", "b", "c"]);
    expect(
      sorted(resolveSource(brain, derive(byId(["a"]), [neighbors(1, "out")])).nodes)
    ).toEqual(["a", "b"]);
    expect(
      sorted(resolveSource(brain, derive(byId(["c"]), [neighbors(1, "in")])).nodes)
    ).toEqual(["b", "c"]);
  });

  it("nests groups to arbitrary depth", () => {
    const brain = seedBrain();
    const nested = derive(
      derive(byId(["a"]), [neighbors(1, "both")]),
      [neighbors(1, "both")]
    );
    expect(sorted(resolveSource(brain, nested).nodes)).toEqual(["a", "b", "c"]);
  });

  it("lets `not` wrap a group → selects everything that is NOT a neighbor (the canonical case)", () => {
    const brain = seedBrain();
    // all minus (a's 1-hop neighborhood {a,b}) = {c, x}.
    const result = applyEffectors(brain, resolveSource(brain, all()), [
      notEffector(derive(byId(["a"]), [neighbors(1, "both")])),
    ]);
    expect(sorted(result.nodes)).toEqual(["c", "x"]);
  });

  it("lets `and` intersect with a group", () => {
    const brain = seedBrain();
    const result = applyEffectors(brain, resolveSource(brain, all()), [
      andEffector(derive(byId(["a"]), [neighbors(1, "both")])),
    ]);
    expect(sorted(result.nodes)).toEqual(["a", "b"]);
  });
});

// People carrying custom top-level `year`/`role` attributes the predicate reads
// (ASSUMPTION-001: the predicate `attr` is a top-level node attribute key), plus
// a non-Person node that would pass the predicate but must be excluded by kind.
// The attribute literals are cast because `year`/`role` are not part of the
// typed `BrainNodeAttributes` surface, but graphology stores them verbatim.
const addPerson = (
  brain: ReturnType<typeof createGraphologyBrain>,
  id: string,
  label: string,
  type: string,
  year: number,
  role: string
) => {
  brain.mutate.addNode(id, {
    id,
    label,
    type,
    year,
    role,
    active: true,
  } as unknown as Parameters<typeof brain.mutate.addNode>[1]);
};

const seedPredicateBrain = () => {
  const brain = createGraphologyBrain();
  addPerson(brain, "ada", "Ada Lovelace", "Person", 2024, "founder");
  addPerson(brain, "alan", "Alan Turing", "Person", 2018, "engineer");
  addPerson(brain, "grace", "Grace Hopper", "Person", 2021, "founder");
  addPerson(brain, "acme", "Acme", "Org", 2030, "founder");
  return brain;
};

describe("derive with a predicate filter (operator-aware)", () => {
  it("keeps only Person nodes with year > 2020", () => {
    const brain = seedPredicateBrain();
    const result = resolveSource(
      brain,
      derive(byKind("Person"), [filter("year", ">", "2020")])
    );
    expect(sorted(result.nodes)).toEqual(["ada", "grace"]);
  });

  it("`~` matches a case-insensitive substring", () => {
    const brain = seedPredicateBrain();
    const result = resolveSource(
      brain,
      derive(byKind("Person"), [filter("label", "~", "ada")])
    );
    expect(sorted(result.nodes)).toEqual(["ada"]);
  });

  it("`!=` excludes matching members", () => {
    const brain = seedPredicateBrain();
    const result = resolveSource(
      brain,
      derive(byKind("Person"), [filter("role", "!=", "founder")])
    );
    expect(sorted(result.nodes)).toEqual(["alan"]);
  });
});

// Characters with `alignedTo` edges to MoralAlignments, used to prove the
// subject-only edge-pattern walk. `nina` (a Character) has NO alignment edge, so
// it must never appear in a result. `lawful`/`chaotic` are the MoralAlignment
// targets — they must NEVER appear in `nodes` (the result is subject-only). The
// `alignedTo` edges run Character → MoralAlignment; `dislikes` is a decoy edge of
// a different type that the typed pattern must skip.
const seedAlignmentBrain = () => {
  const brain = createGraphologyBrain();
  for (const id of ["arthur", "morgan", "nina"]) {
    brain.mutate.addNode(id, { id, label: id, type: "Character", active: true });
  }
  for (const id of ["lawful", "chaotic"]) {
    brain.mutate.addNode(id, {
      id,
      label: id,
      type: "MoralAlignment",
      active: true,
    });
  }
  // arthur → lawful, morgan → chaotic (Character → MoralAlignment, alignedTo).
  brain.mutate.addEdge("e-arthur-lawful", "arthur", "lawful", {
    id: "e-arthur-lawful",
    source: "arthur",
    target: "lawful",
    type: "alignedTo",
    active: true,
  });
  brain.mutate.addEdge("e-morgan-chaotic", "morgan", "chaotic", {
    id: "e-morgan-chaotic",
    source: "morgan",
    target: "chaotic",
    type: "alignedTo",
    active: true,
  });
  // Decoy: a different edge type between two Characters, must be skipped by the
  // typed pattern.
  brain.mutate.addEdge("e-arthur-morgan", "arthur", "morgan", {
    id: "e-arthur-morgan",
    source: "arthur",
    target: "morgan",
    type: "dislikes",
    active: true,
  });
  return brain;
};

describe("edgePattern (subject-only relationship walk)", () => {
  it("returns the `from`-side Characters (NOT the MoralAlignments) and carries the matched edges", () => {
    const brain = seedAlignmentBrain();
    const result = resolveSource(
      brain,
      edgePattern(byKind("Character"), "out", "alignedTo", byKind("MoralAlignment"))
    );
    // Subject-only: only Characters with an outgoing alignedTo edge.
    expect(sorted(result.nodes)).toEqual(["arthur", "morgan"]);
    // Far endpoints are a constraint, never added to the result.
    expect(result.nodes.has("lawful")).toBe(false);
    expect(result.nodes.has("chaotic")).toBe(false);
    // Matched edge keys are carried for `select` painting.
    expect(sorted(result.edges)).toEqual([
      "e-arthur-lawful",
      "e-morgan-chaotic",
    ]);
  });

  it("`direction: in` returns the target-side subject instead", () => {
    const brain = seedAlignmentBrain();
    // From the MoralAlignment side, walking incoming alignedTo edges, the
    // subject is the target endpoint (the MoralAlignment), constrained to
    // Characters on the far side.
    const result = resolveSource(
      brain,
      edgePattern(byKind("MoralAlignment"), "in", "alignedTo", byKind("Character"))
    );
    expect(sorted(result.nodes)).toEqual(["chaotic", "lawful"]);
    expect(result.nodes.has("arthur")).toBe(false);
    expect(result.nodes.has("morgan")).toBe(false);
    expect(sorted(result.edges)).toEqual([
      "e-arthur-lawful",
      "e-morgan-chaotic",
    ]);
  });

  it("`direction: both` matches regardless of orientation", () => {
    const brain = seedAlignmentBrain();
    // Characters on either end of an alignedTo edge — only the Characters are
    // the `from` set, so the alignments are excluded by the `from` constraint.
    const result = resolveSource(
      brain,
      edgePattern(byKind("Character"), "both", "alignedTo", byKind("MoralAlignment"))
    );
    expect(sorted(result.nodes)).toEqual(["arthur", "morgan"]);
    expect(sorted(result.edges)).toEqual([
      "e-arthur-lawful",
      "e-morgan-chaotic",
    ]);
  });

  it("`to: undefined` ignores the far-endpoint kind (any target)", () => {
    const brain = seedAlignmentBrain();
    const result = resolveSource(
      brain,
      edgePattern(byKind("Character"), "out", "alignedTo")
    );
    // Same Characters: the alignedTo edges land on MoralAlignments regardless.
    expect(sorted(result.nodes)).toEqual(["arthur", "morgan"]);
    expect(sorted(result.edges)).toEqual([
      "e-arthur-lawful",
      "e-morgan-chaotic",
    ]);
  });

  it("an unknown edge type returns empty nodes and edges", () => {
    const brain = seedAlignmentBrain();
    const result = resolveSource(
      brain,
      edgePattern(byKind("Character"), "out", "loves", byKind("MoralAlignment"))
    );
    expect(sorted(result.nodes)).toEqual([]);
    expect(sorted(result.edges)).toEqual([]);
  });
});

describe("evaluatePipelineCached", () => {
  it("hits the cache on subsequent calls and misses when brain version changes", () => {
    const brain = seedBrain();
    const source = byId(["a"]);
    const effectors = [neighbors(1, "both")];

    // Clear cache first
    clearPipelineCache();

    // First call (cache miss)
    const res1 = evaluatePipelineCached(brain, source, effectors);
    expect(sorted(res1.nodes)).toEqual(["a", "b"]);

    // Second call (cache hit - identical reference)
    const res2 = evaluatePipelineCached(brain, source, effectors);
    expect(res2).toBe(res1);

    // Mutate the brain (increment version)
    brain.mutate.addNode("y", { id: "y", label: "y", type: "Node", active: true });

    // Third call (cache miss due to version change - new reference)
    const res3 = evaluatePipelineCached(brain, source, effectors);
    expect(res3).not.toBe(res1);
    expect(sorted(res3.nodes)).toEqual(["a", "b"]);
  });

  it("evicts least recently used entries when cache bounds are exceeded", () => {
    const brain = seedBrain();
    clearPipelineCache();

    // Create 257 distinct queries
    const res1 = evaluatePipelineCached(brain, byId(["a"]), []);
    for (let i = 0; i < 256; i++) {
      evaluatePipelineCached(brain, byId([`n${i}`]), []);
    }

    // Since maxKeys is 256, the first query (byId(["a"])) should have been evicted
    const res1Again = evaluatePipelineCached(brain, byId(["a"]), []);
    expect(res1Again).not.toBe(res1);
  });

  it("only invalidates result-dependent pipelines when a query result lands", () => {
    const brain = seedBrain();
    clearPipelineCache();
    useSemanticQueryResultStore.getState().clear();

    // A pipeline with NO byQueryResult dependency, and one WITH.
    const independent = evaluatePipelineCached(brain, byKind("Node"), []);
    const dependent = evaluatePipelineCached(
      brain,
      { kind: "byQueryResult", queryId: "semantic:landing" },
      []
    );

    // An unrelated semantic result lands → bumps the global queryResultsVersion.
    const descriptor = semanticQueryDescriptor("semantic:landing", {
      queryText: "x",
      threshold01: 0.3,
      limit: 10,
      scope: "attached-scene",
    });
    useSemanticQueryResultStore.getState().upsertDescriptor(descriptor, true);

    // The result-dependent pipeline is re-resolved (proves the version bumped)…
    expect(
      evaluatePipelineCached(
        brain,
        { kind: "byQueryResult", queryId: "semantic:landing" },
        []
      )
    ).not.toBe(dependent);
    // …while the result-independent pipeline stays cached (no full-cache nuke).
    expect(evaluatePipelineCached(brain, byKind("Node"), [])).toBe(independent);
  });

  it("respects registerArrayCacheKey to bypass array sorting in getArrayRefKey", () => {
    const brain = seedBrain();
    clearPipelineCache();

    const arr1 = ["a", "b"];
    registerArrayCacheKey(arr1, "my-custom-key");

    const arr2 = ["b", "a"];
    registerArrayCacheKey(arr2, "my-custom-key"); // same key

    const res1 = evaluatePipelineCached(brain, { kind: "byId", ids: arr1 }, []);
    const res2 = evaluatePipelineCached(brain, { kind: "byId", ids: arr2 }, []);

    // They should hit the same cache entry due to the shared registered key.
    expect(res2).toBe(res1);
  });

  it("invalidates cache when query-relevant style attributes change, bypassing topologyVersion stability", () => {
    const brain = seedBrain();
    clearPipelineCache();

    // Node "a" starts with isDimmed: false.
    brain.mutate.updateNodeAttribute("a", "isDimmed", false);

    const source = byId(["a"]);
    const effectors = [filter("isDimmed", "=", "false")];

    // First call (cache miss)
    const res1 = evaluatePipelineCached(brain, source, effectors);
    expect(sorted(res1.nodes)).toEqual(["a"]);

    // Second call (cache hit - identical reference since attributes haven't changed)
    const res2 = evaluatePipelineCached(brain, source, effectors);
    expect(res2).toBe(res1);

    // Modify isDimmed attribute of node "a" to true.
    // Since isDimmed is a style attribute, this does NOT increment topologyVersion.
    const beforeTopologyVersion = brain.topologyVersion;
    brain.mutate.updateNodeAttribute("a", "isDimmed", true);
    expect(brain.topologyVersion).toBe(beforeTopologyVersion); // confirm topologyVersion is unchanged

    // Third call (cache miss because the query filters on isDimmed, which was updated)
    const res3 = evaluatePipelineCached(brain, source, effectors);
    expect(res3).not.toBe(res1);
    expect(sorted(res3.nodes)).toEqual([]);
  });
});

describe("and (set intersection) — smallest-operand path", () => {
  it("equals a naive 3-set intersection regardless of operand sizes", () => {
    const brain = seedBrain();
    const s1 = byKind("Node"); // {a,b,c,x}
    const s2 = byId(["a", "b"]); // {a,b}
    const s3 = byId(["b", "c"]); // {b,c}

    const r1 = resolveSource(brain, s1);
    const r2 = resolveSource(brain, s2);
    const r3 = resolveSource(brain, s3);
    // Naive reference intersection over the three resolved node sets.
    const naive = [...r1.nodes].filter((n) => r2.nodes.has(n) && r3.nodes.has(n));

    const result = resolveSource(brain, { kind: "and", sources: [s1, s2, s3] });
    expect(sorted(result.nodes)).toEqual([...naive].sort());
    expect(sorted(result.nodes)).toEqual(["b"]);
  });

  it("is order-independent — the smallest operand may sit in any position", () => {
    const brain = seedBrain();
    const a = resolveSource(brain, {
      kind: "and",
      sources: [byId(["a", "b"]), byKind("Node"), byId(["b", "c"])],
    });
    const b = resolveSource(brain, {
      kind: "and",
      sources: [byKind("Node"), byId(["b", "c"]), byId(["a", "b"])],
    });
    expect(sorted(a.nodes)).toEqual(sorted(b.nodes));
    expect(sorted(a.nodes)).toEqual(["b"]);
  });
});
