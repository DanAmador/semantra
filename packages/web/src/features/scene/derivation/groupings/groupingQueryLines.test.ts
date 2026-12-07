import { beforeEach, describe, expect, it } from "vitest";

import { groupingQueryLines, queryLinesSignature } from "./groupingQueryLines";

import { createGraphologyBrain, type GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { queryResultRegistry, registerProducerResult } from "@/entities/query/lib/queryResultRegistryStore";
import { byKind, byQueryResult } from "@/entities/query/model/derivedQuery";
import { resultIdForNamedQuery, type NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

/**
 * A pipeline line that reads another query's result (`@handle`) is worked out again on every
 * named-query-store write (`evaluatePipelineCached`), so it hands back a new Set each time. The
 * line's Set keeps its identity while its members are the same, so the signature a `queries`
 * Grouping is cached by does not change on a write that moved nothing.
 */

const line = (id: string, patch: Partial<NamedQuery> = {}): NamedQuery => ({
  id,
  handle: id,
  origin: "user",
  action: "highlight",
  producer: { kind: "pipeline", source: byKind("code"), effectors: [] },
  ...patch,
});

/** A line asking for another query's result and a kind: `and` builds a new Set each time it is worked out. */
const readsResultOf = (resultId: string): NamedQuery =>
  line("reads", {
    producer: {
      kind: "pipeline",
      source: { kind: "and", sources: [byQueryResult(resultId), byKind("code")] },
      effectors: [],
    },
  });

let brain: GraphologyBrain;

beforeEach(async () => {
  queryResultRegistry.clear();
  useNamedQueryStore.getState().clear();
  brain = createGraphologyBrain();
  await brain.ingest({
    nodes: [
      { id: "a", label: "a", type: "code", properties: {} },
      { id: "b", label: "b", type: "code", properties: {} },
      { id: "c", label: "c", type: "doc", properties: {} },
    ],
    links: [],
  });
});

describe("groupingQueryLines", () => {
  it("keeps the signature through a store write when a @handle line's members did not change", () => {
    const base = line("base");
    registerProducerResult({
      kind: "pipeline",
      resultId: resultIdForNamedQuery(base),
      nodeIds: new Set(["a", "b"]),
    });
    const reads = readsResultOf(resultIdForNamedQuery(base));
    const queries = [base, reads];
    const first = groupingQueryLines(brain, queries);
    const firstSignature = queryLinesSignature(first);
    const readsNodes = first.find((entry) => entry.id === "reads")!.nodes;
    expect([...readsNodes].sort()).toEqual(["a", "b"]);

    // Any write to the named-query store (a selection click, a status change) bumps the version.
    useNamedQueryStore.setState({ queries: [...queries], status: {} });
    useNamedQueryStore.setState({ queries: [...queries], status: {} });
    const second = groupingQueryLines(brain, queries);
    expect(second.find((entry) => entry.id === "reads")!.nodes).toBe(readsNodes);
    expect(queryLinesSignature(second)).toBe(firstSignature);
  });

  it("still changes the signature when the members change", () => {
    const base = line("base");
    const id = resultIdForNamedQuery(base);
    registerProducerResult({ kind: "pipeline", resultId: id, nodeIds: new Set(["a", "b"]) });
    const reads = readsResultOf(id);
    const before = queryLinesSignature(groupingQueryLines(brain, [base, reads]));
    registerProducerResult({ kind: "pipeline", resultId: id, nodeIds: new Set(["a"]) });
    expect(queryLinesSignature(groupingQueryLines(brain, [base, reads]))).not.toBe(before);
  });
});
