import { beforeEach, describe, expect, it, vi } from "vitest";

import { evaluateQueryGraph } from "./evaluateQueryGraph";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import {
  byKind,
  byQueryResult,
  orEffector,
} from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";


const sorted = (set: Set<string>) => [...set].sort();

const pipeline = (id: string, refIds: string[] = []): NamedQuery => ({
  id,
  handle: id,
  producer: {
    kind: "pipeline",
    // A pipeline that itself references other queries (for cycle/dep tests).
    source: refIds.length
      ? { kind: "or", sources: refIds.map((r) => byQueryResult(r)) }
      : byKind("Person"),
    effectors: [],
  },
});

const seedPeople = () => {
  const brain = createGraphologyBrain();
  for (const id of ["p1", "p2"]) {
    brain.mutate.addNode(id, { id, label: id, type: "Person", active: true });
  }
  return brain;
};

describe("evaluateQueryGraph", () => {
  beforeEach(() => {
    queryResultRegistry.clear();
  });

  it("runs referenced queries (async), registers results, and folds the algebra", async () => {
    const brain = createGraphologyBrain();
    const nqA = pipeline("a");
    const nqB = pipeline("b");
    const byResultId: Record<string, NamedQuery> = {
      "named:a": nqA,
      "named:b": nqB,
    };

    // Mocked runner resolves async and writes the resolved node-id set.
    const runQuery = vi.fn(async (nq: NamedQuery) => {
      const ids = nq.id === "a" ? ["n1", "n2"] : ["n2", "n3"];
      const resultId = `named:${nq.id}`;
      queryResultRegistry.register({
        kind: "pipeline",
        resultId,
        nodeIds: new Set(ids),
      });
      return { resultId, count: ids.length };
    });

    const result = await evaluateQueryGraph(
      byQueryResult("named:a"),
      [orEffector(byQueryResult("named:b"))],
      {
        brain,
        sourceId: "proj",
        lookupByResultId: (id) => byResultId[id],
        runQuery,
      }
    );

    expect(runQuery).toHaveBeenCalledTimes(2);
    expect(sorted(result.targets.nodes)).toEqual(["n1", "n2", "n3"]);
    expect(result.perQueryStatus.a).toEqual({ state: "done", count: 2 });
    expect(result.perQueryStatus.b).toEqual({ state: "done", count: 2 });
    expect(result.cycle).toBeUndefined();
  });

  it("runs independent queries concurrently and a dependent only after its dep", async () => {
    // top references @a, @b (independent → layer 0) and @c which depends on @a
    // (layer 1). @a and @b must start together; @c must wait for @a.
    const nqA = pipeline("a");
    const nqB = pipeline("b");
    const nqC = pipeline("c", ["named:a"]);
    const byResultId: Record<string, NamedQuery> = {
      "named:a": nqA,
      "named:b": nqB,
      "named:c": nqC,
    };

    const started: string[] = [];
    const resolvers: Record<string, () => void> = {};
    const runQuery = vi.fn(
      (nq: NamedQuery) =>
        new Promise<{ resultId: string; count: number }>((resolve) => {
          started.push(nq.id);
          resolvers[nq.id] = () => {
            const resultId = `named:${nq.id}`;
            queryResultRegistry.register({
              kind: "pipeline",
              resultId,
              nodeIds: new Set([nq.id]),
            });
            resolve({ resultId, count: 1 });
          };
        })
    );

    const promise = evaluateQueryGraph(
      byQueryResult("named:a"),
      [orEffector(byQueryResult("named:b")), orEffector(byQueryResult("named:c"))],
      {
        brain: createGraphologyBrain(),
        sourceId: "proj",
        lookupByResultId: (id) => byResultId[id],
        runQuery,
      }
    );

    // Layer 0 (@a, @b) is dispatched synchronously and concurrently; @c waits.
    expect(started.sort()).toEqual(["a", "b"]);
    expect(started).not.toContain("c");

    resolvers.a();
    resolvers.b();
    await new Promise((r) => setTimeout(r, 0));

    // With @a resolved, layer 1 (@c) now starts.
    expect(started).toContain("c");
    resolvers.c();

    const result = await promise;
    expect(result.perQueryStatus.c).toEqual({ state: "done", count: 1 });
    expect(result.cycle).toBeUndefined();
  });

  it("detects a reference cycle and short-circuits without running", async () => {
    // a → b → a
    const nqA = pipeline("a", ["named:b"]);
    const nqB = pipeline("b", ["named:a"]);
    const byResultId: Record<string, NamedQuery> = {
      "named:a": nqA,
      "named:b": nqB,
    };
    const runQuery = vi.fn();

    const result = await evaluateQueryGraph(byQueryResult("named:a"), [], {
      brain: createGraphologyBrain(),
      sourceId: "proj",
      lookupByResultId: (id) => byResultId[id],
      runQuery,
    });

    expect(runQuery).not.toHaveBeenCalled();
    expect(result.cycle).toBeDefined();
    expect(result.perQueryStatus.a?.state).toBe("error");
    expect(result.targets.nodes.size).toBe(0);
  });

  it("resolves a ref-free (traversal-only) graph without invoking the runner", async () => {
    const runQuery = vi.fn();
    const result = await evaluateQueryGraph(byKind("Person"), [], {
      brain: seedPeople(),
      sourceId: "proj",
      lookupByResultId: () => undefined,
      runQuery,
    });

    expect(runQuery).not.toHaveBeenCalled();
    expect(sorted(result.targets.nodes)).toEqual(["p1", "p2"]);
  });
});
