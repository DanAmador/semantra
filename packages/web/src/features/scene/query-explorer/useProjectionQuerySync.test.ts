import { beforeEach, describe, expect, it } from "vitest";

import {
  ACTIVE_QUERY_FOCUS_ID_PREFIX,
  activeQueryFocusId,
  buildActiveQueryFocusQuery,
  syncActiveQueryFocus,
} from "./useProjectionQuerySync";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { isSerializableQuery } from "@/entities/query/model/queryOrigin";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { serializeWorkspace } from "@/entities/workspace/workspaceDoc";
import { evaluatePipelineCached } from "@/features/scene/derivation/pipelineResolvers";

const queryA = {
  id: "q-a",
  handle: "qa",
  origin: "user" as const,
  producer: { kind: "pipeline" as const, source: { kind: "byKind" as const, nodeKind: "Person" }, effectors: [] },
};

const queryB = {
  id: "q-b",
  handle: "qb",
  origin: "user" as const,
  producer: { kind: "pipeline" as const, source: { kind: "byKind" as const, nodeKind: "Org" }, effectors: [] },
};

describe("not-source universe semantics (F1 precondition)", () => {
  it("not(byId([x])) resolves to every graph node except x, regardless of active flags", () => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("x", { label: "X", active: true } as never);
    brain.mutate.addNode("y", { label: "Y", active: true } as never);
    brain.mutate.addNode("z", { label: "Z", active: false } as never);

    const targets = evaluatePipelineCached(
      brain,
      { kind: "not", source: { kind: "byId", ids: ["x"] } },
      []
    );

    expect([...targets.nodes].sort()).toEqual(["y", "z"]);
    expect(targets.edges.size).toBe(0);
  });
});

describe("buildActiveQueryFocusQuery", () => {
  it("builds a transient system-projection query dimming the complement of the active query's result", () => {
    const focus = buildActiveQueryFocusQuery(queryA);

    expect(focus.id).toBe(activeQueryFocusId("q-a"));
    expect(focus.id.startsWith(ACTIVE_QUERY_FOCUS_ID_PREFIX)).toBe(true);
    expect(focus.role).toBe("system-projection");
    expect(focus.transient).toBe(true);
    expect(focus.origin).toBe("system");
    expect(focus.action).toBe("dim");
    expect(focus.producer).toEqual({
      kind: "pipeline",
      source: {
        kind: "not",
        source: { kind: "byQueryResult", queryId: "named:q-a" },
      },
      effectors: [],
    });
  });

  it("never serializes — role/transient combination is dropped by isSerializableQuery", () => {
    const focus = buildActiveQueryFocusQuery(queryA);
    expect(isSerializableQuery(focus)).toBe(false);
  });
});

describe("syncActiveQueryFocus", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useNamedQueryStore.getState().setActiveQuery(null);
  });

  const dimQueries = () =>
    useNamedQueryStore
      .getState()
      .queries.filter((q) => q.id.startsWith(ACTIVE_QUERY_FOCUS_ID_PREFIX));

  it("does nothing when no query is active", () => {
    useNamedQueryStore.getState().setAll([queryA, queryB]);
    syncActiveQueryFocus(null, useNamedQueryStore.getState().queries);

    expect(dimQueries()).toHaveLength(0);
  });

  it("activating a query creates exactly one dim projection targeting its complement", () => {
    useNamedQueryStore.getState().setAll([queryA, queryB]);

    syncActiveQueryFocus("q-a", useNamedQueryStore.getState().queries);

    const dims = dimQueries();
    expect(dims).toHaveLength(1);
    expect(dims[0]!.id).toBe(activeQueryFocusId("q-a"));
    expect(dims[0]!.action).toBe("dim");
    expect(dims[0]!.producer).toMatchObject({
      source: { kind: "not", source: { kind: "byQueryResult", queryId: "named:q-a" } },
    });
  });

  it("switching the active query moves the projection to follow it", () => {
    useNamedQueryStore.getState().setAll([queryA, queryB]);

    syncActiveQueryFocus("q-a", useNamedQueryStore.getState().queries);
    expect(dimQueries()).toHaveLength(1);
    expect(dimQueries()[0]!.id).toBe(activeQueryFocusId("q-a"));

    syncActiveQueryFocus("q-b", useNamedQueryStore.getState().queries);

    const dims = dimQueries();
    expect(dims).toHaveLength(1);
    expect(dims[0]!.id).toBe(activeQueryFocusId("q-b"));
    expect(dims[0]!.producer).toMatchObject({
      source: { kind: "not", source: { kind: "byQueryResult", queryId: "named:q-b" } },
    });
  });

  it("deactivating removes the projection", () => {
    useNamedQueryStore.getState().setAll([queryA, queryB]);

    syncActiveQueryFocus("q-a", useNamedQueryStore.getState().queries);
    expect(dimQueries()).toHaveLength(1);

    syncActiveQueryFocus(null, useNamedQueryStore.getState().queries);
    expect(dimQueries()).toHaveLength(0);
  });

  it("workspace export never contains a semantic-dim: query", () => {
    useNamedQueryStore.getState().setAll([queryA, queryB]);

    syncActiveQueryFocus("q-a", useNamedQueryStore.getState().queries);
    expect(dimQueries()).toHaveLength(1);

    const doc = serializeWorkspace();
    const leaked = doc.namedQueries.some((q) =>
      q.id.startsWith(ACTIVE_QUERY_FOCUS_ID_PREFIX)
    );
    expect(leaked).toBe(false);
  });
});
