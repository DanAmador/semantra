import { beforeEach, describe, expect, it } from "vitest";

import { resolveProducerTargets } from "./resolveProducerTargets";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import { byId } from "@/entities/query/model/derivedQuery";
import {
  resultIdForNamedQuery,
  type NamedQuery,
} from "@/entities/query/model/namedQuery";

const seedBrain = () => {
  const brain = createGraphologyBrain();
  brain.mutate.addNode("A", { id: "A", label: "A", type: "T", active: true });
  brain.mutate.addNode("B", { id: "B", label: "B", type: "T", active: true });
  return brain;
};

describe("resolveProducerTargets", () => {
  beforeEach(() => queryResultRegistry.clear());

  it("resolves a pipeline producer live against the brain", () => {
    const brain = seedBrain();
    const q: NamedQuery = {
      id: "pipe",
      handle: "pipe",
      producer: { kind: "pipeline", source: byId(["A"]), effectors: [] },
    };
    expect([...(resolveProducerTargets(brain, q)?.nodes ?? [])]).toEqual(["A"]);
  });

  it("resolves a sink producer's scored registry record (node-only)", () => {
    const brain = seedBrain();
    const sink: NamedQuery = {
      id: "sink",
      handle: "sink",
      producer: {
        kind: "sink",
        text: "x",
        threshold01: 0.5,
        limit: 50,
        scope: "attached-scene",
      },
    };
    // `semanticQueryResultStore.syncRegistry` registers exactly this record for a
    // sink (a `generator`-kind scored record at the sink's canonical result id).
    queryResultRegistry.register({
      kind: "generator",
      resultId: resultIdForNamedQuery(sink),
      sourceId: "",
      nodeIds: new Set(["A"]),
      scoreByNodeId: new Map([["A", 0.9]]),
    });
    const targets = resolveProducerTargets(brain, sink);
    expect([...(targets?.nodes ?? [])]).toEqual(["A"]);
    expect(targets?.edges.size).toBe(0);
  });

  // SU8: compounds register their union under the parent's result id (as a
  // `pipeline`-kind record, via `recomputeCompoundCount`); the seam must read it
  // like a generator — node-only.
  it("SU8: resolves a compound producer's registered union record (node-only)", () => {
    const brain = seedBrain();
    const child: NamedQuery = {
      id: "child",
      handle: "child",
      producer: { kind: "pipeline", source: byId(["A"]), effectors: [] },
    };
    const compound: NamedQuery = {
      id: "compound",
      handle: "compound",
      producer: { kind: "compound", op: "union", children: [child] },
    };
    queryResultRegistry.register({
      kind: "pipeline",
      resultId: resultIdForNamedQuery(compound),
      nodeIds: new Set(["A", "B"]),
    });

    const targets = resolveProducerTargets(brain, compound);
    // Today FAILS: the compound arm returns null.
    expect([...(targets?.nodes ?? [])].sort()).toEqual(["A", "B"]);
    expect(targets?.edges.size).toBe(0);
  });

  it("SU8: a compound whose children have not run has no record → empty (paints nothing)", () => {
    const brain = seedBrain();
    const compound: NamedQuery = {
      id: "empty-compound",
      handle: "emptycompound",
      producer: { kind: "compound", op: "union", children: [] },
    };
    const targets = resolveProducerTargets(brain, compound);
    expect(targets?.nodes.size).toBe(0);
    expect(targets?.edges.size).toBe(0);
  });
});
