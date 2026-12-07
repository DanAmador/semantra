import { beforeEach, describe, expect, it } from "vitest";

import { applyEffectors, resolveSource } from "./pipelineResolver";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { queryResultRegistry, registerProducerResult } from "@/entities/query/lib/queryResultRegistryStore";
import { runNamedQuery } from "@/entities/query/lib/runNamedQuery";
import {
  byKind,
  byQueryResult,
  edgePattern,
  neighbors,
  pathThrough,
  type Source,
} from "@/entities/query/model/derivedQuery";
import { resultIdForNamedQuery, type NamedQuery } from "@/entities/query/model/namedQuery";

type Brain = ReturnType<typeof createGraphologyBrain>;

/** A chain a-b-c-d-e, with a Group g that contains a and d. */
const chain = (): Brain => {
  const brain = createGraphologyBrain();
  for (const id of ["a", "b", "c", "d", "e", "g"]) {
    brain.mutate.addNode(id, { id, label: id, type: id === "g" ? "Group" : "Part", active: true });
  }
  const link = (source: string, target: string, type = "contact") =>
    brain.mutate.addEdge(`${source}-${target}`, source, target, { id: `${source}-${target}`, source, target, type, active: true });
  link("a", "b");
  link("b", "c");
  link("c", "d");
  link("d", "e");
  link("g", "a", "contains");
  link("g", "d", "contains");
  return brain;
};

const sorted = (set: Iterable<string>) => [...set].sort();

const pipelineQuery = (id: string, source: Source): NamedQuery => ({
  id,
  handle: id,
  label: id,
  origin: "user",
  producer: { kind: "pipeline", source, effectors: [] },
});

describe("@handle carries a query's links as well as its nodes (#234)", () => {
  beforeEach(() => {
    queryResultRegistry.clear();
  });

  it("gives a path's route links to a query that reads it by handle", async () => {
    const brain = chain();
    const route = pipelineQuery("route", pathThrough([["a"], ["d"]], ["contains"]));
    await runNamedQuery(route, { brain, sourceId: "sample" });

    const read = resolveSource(brain, byQueryResult(resultIdForNamedQuery(route)));
    expect(sorted(read.nodes)).toEqual(["a", "b", "c", "d"]);
    expect(sorted(read.edges)).toEqual(["a-b", "b-c", "c-d"]);

    // `@route expand 1` keeps the whole route.
    const expanded = applyEffectors(brain, read, [neighbors(1)]);
    expect(sorted(expanded.edges)).toEqual(["a-b", "b-c", "c-d"]);
    expect(expanded.nodes.has("e")).toBe(true);
  });

  it("gives an edge pattern's matched links", async () => {
    const brain = chain();
    const holds = pipelineQuery("holds", edgePattern(byKind("Group"), "out", "contains"));
    await runNamedQuery(holds, { brain, sourceId: "sample" });

    const read = resolveSource(brain, byQueryResult(resultIdForNamedQuery(holds)));
    expect(sorted(read.nodes)).toEqual(["g"]);
    expect(sorted(read.edges)).toEqual(["g-a", "g-d"]);
  });

  it("keeps a scored result's links of the nodes that pass minScore, and drops links the graph lost", () => {
    const brain = chain();
    registerProducerResult({
      kind: "generator",
      resultId: "semantic:scored",
      sourceId: "",
      nodeIds: new Set(["a", "b", "c"]),
      scoreByNodeId: new Map([
        ["a", 0.2],
        ["b", 0.3],
        ["c", 0.9],
      ]),
      edgeKeys: new Set(["a-b", "b-c", "c-d", "gone"]),
    });

    const all = resolveSource(brain, byQueryResult("semantic:scored"));
    expect(sorted(all.edges)).toEqual(["a-b", "b-c", "c-d"]);

    const passing = resolveSource(brain, byQueryResult("semantic:scored", 0.5));
    expect(sorted(passing.nodes)).toEqual(["c"]);
    expect(sorted(passing.edges)).toEqual(["b-c", "c-d"]);
  });
});
