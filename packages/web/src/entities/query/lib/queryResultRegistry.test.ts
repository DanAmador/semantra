import { beforeEach, describe, expect, it } from "vitest";

import { queryResultNodeIds } from "./queryResultRegistry";

import {
  resultIdForNamedQuery,
  type NamedQuery,
} from "@/entities/query/model/namedQuery";
import { semanticQueryDescriptor } from "@/entities/query/model/semanticQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";

/**
 * Loading an imported file mints exactly this: one remote producer whose
 * plan carries the bare `load` operation ("materialize this source's data").
 */
const loadAllQuery = (): NamedQuery => ({
  id: "load-all:project-a",
  handle: "loadall_project_a",
  producer: {
    kind: "remote",
    plan: {
      kind: "remote",
      connectorId: "imported",
      sourceId: "project-a",
      sourceName: "Project A",
      operation: { kind: "load" },
    },
  },
});


describe("queryResultNodeIds — materializing → in-graph bridge", () => {
  beforeEach(() => {
    useSemanticQueryResultStore.getState().clear();
    useNamedQueryStore.getState().clear();
  });

  it("resolves a semantic result's scored rows above minScore", () => {
    const descriptor = semanticQueryDescriptor("semantic:founders", {
      queryText: "founders",
      threshold01: 0.3,
      limit: 100,
      scope: "attached-scene",
    });
    const store = useSemanticQueryResultStore.getState();
    store.upsertDescriptor(descriptor, true);
    store.setRows(
      descriptor.id,
      [
        rowOf(descriptor.id, "p1", 0.75, true),
        rowOf(descriptor.id, "p2", 0.25, false),
      ],
      []
    );

    expect([...queryResultNodeIds(descriptor.id, 0.5)]).toEqual(["p1"]);
  });

  it("resolves a structural subgraph's materialized node ids", () => {
    const store = useNamedQueryStore.getState();
    const query = loadAllQuery();
    store.upsert(query);
    store.setStatus("loadall_project_a", {
      state: "done",
      enabled: true,
      materializations: [
        {
          sourceId: "project-a",
          payload: {
            nodes: [
              { id: "n1", label: "N1", type: "Person" },
              { id: "n2", label: "N2", type: "Person" },
            ],
            links: [],
          },
        },
      ],
    });

    expect([...queryResultNodeIds(resultIdForNamedQuery(query))].sort()).toEqual([
      "n1",
      "n2",
    ]);
  });

  it("excludes a disabled structural subgraph", () => {
    const store = useNamedQueryStore.getState();
    const query = loadAllQuery();
    store.upsert(query);
    store.setStatus("loadall_project_a", {
      state: "done",
      enabled: false,
      materializations: [
        {
          sourceId: "project-a",
          payload: {
            nodes: [{ id: "n1", label: "N1", type: "Person" }],
            links: [],
          },
        },
      ],
    });

    expect(queryResultNodeIds(resultIdForNamedQuery(query)).size).toBe(0);
  });

  it("returns an empty set for an unknown query id", () => {
    expect(queryResultNodeIds("does-not-exist").size).toBe(0);
  });

  it("memoizes the resolved set while the upstream entry is unchanged", () => {
    const descriptor = semanticQueryDescriptor("semantic:memo", {
      queryText: "memo",
      threshold01: 0.3,
      limit: 100,
      scope: "attached-scene",
    });
    const store = useSemanticQueryResultStore.getState();
    store.upsertDescriptor(descriptor, true);
    store.setRows(descriptor.id, [rowOf(descriptor.id, "p1", 0.9, true)], []);

    const a = queryResultNodeIds(descriptor.id);
    const b = queryResultNodeIds(descriptor.id);
    expect(b).toBe(a); // same reference — no re-scan / re-allocation
  });

  it("rebuilds the set after the result changes", () => {
    const descriptor = semanticQueryDescriptor("semantic:memo2", {
      queryText: "memo2",
      threshold01: 0.3,
      limit: 100,
      scope: "attached-scene",
    });
    const store = useSemanticQueryResultStore.getState();
    store.upsertDescriptor(descriptor, true);
    store.setRows(descriptor.id, [rowOf(descriptor.id, "p1", 0.9, true)], []);
    const first = queryResultNodeIds(descriptor.id);

    store.setRows(
      descriptor.id,
      [
        rowOf(descriptor.id, "p1", 0.9, true),
        rowOf(descriptor.id, "p2", 0.8, true),
      ],
      []
    );
    const second = queryResultNodeIds(descriptor.id);

    expect(second).not.toBe(first); // entry changed → memo invalidated
    expect([...second].sort()).toEqual(["p1", "p2"]);
  });
});

const rowOf = (
  queryId: string,
  nodeId: string,
  score: number,
  passesThreshold: boolean
) => ({
  queryId,
  sourceId: "project-a",
  nodeId,
  score,
  rank: 1,
  inScene: true,
  passesThreshold,
});
