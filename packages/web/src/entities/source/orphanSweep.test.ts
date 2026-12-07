import { describe, expect, it } from "vitest";

import { findOrphanNodes } from "./orphanSweep";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type {
  NamedQuery,
  NamedQueryStatus,
} from "@/entities/query/model/namedQuery";
import type { RemoteQueryPlan } from "@/entities/query/model/remoteQuery";

const emptyPayload = { nodes: [], links: [] };

/** The whole-source import a `load` operation performs — what attaching a source mints. */
const loadPlan = (sourceId: string): RemoteQueryPlan => ({
  kind: "remote",
  connectorId: "imported",
  sourceId,
  sourceName: sourceId,
  operation: { kind: "load" },
});

const addNode = (
  brain: ReturnType<typeof createGraphologyBrain>,
  id: string
) => brain.mutate.addNode(id, { id, label: id.toUpperCase(), type: "Entity", active: true });

/**
 * Mirrors `sceneDataSourceStore.spawnSubgraph`: a materialized node lands under
 * the COMPOUND key `${baseSourceId}:${subgraphId}` (subgraphId = the query id).
 */
const compoundKey = (base: string, sub: string) => `${base}:${sub}`;

describe("findOrphanNodes", () => {
  it("reports exactly the hand-ingested stray node, not the query-owned ones", () => {
    const brain = createGraphologyBrain();
    // Two nodes owned by an enabled query, materialized under its compound key.
    addNode(brain, "a1");
    addNode(brain, "a2");
    // One stray node ingested outside the query layer (a detach bypass / direct
    // scene write) under a source key no enabled query claims.
    addNode(brain, "stray1");

    const q1: NamedQuery = {
      id: "q1",
      handle: "q1",
      producer: { kind: "remote", plan: loadPlan("srcA") },
    };

    const status: Record<string, NamedQueryStatus> = {
      q1: {
        enabled: true,
        materializations: [{ sourceId: "srcA", payload: emptyPayload }],
      },
    };

    const sourceIndex = new Map<string, Set<string>>([
      [compoundKey("srcA", "q1"), new Set(["a1", "a2"])],
      ["manual:stray", new Set(["stray1"])],
    ]);

    expect(findOrphanNodes(brain, [q1], status, sourceIndex, new Set())).toEqual([
      "stray1",
    ]);
  });

  it("treats nodes whose only owner is disabled as orphans", () => {
    const brain = createGraphologyBrain();
    addNode(brain, "d1");

    const disabled: NamedQuery = {
      id: "q1",
      handle: "q1",
      enabled: false,
      producer: { kind: "remote", plan: loadPlan("srcA") },
    };

    const status: Record<string, NamedQueryStatus> = {
      q1: {
        enabled: false,
        materializations: [{ sourceId: "srcA", payload: emptyPayload }],
      },
    };

    const sourceIndex = new Map<string, Set<string>>([
      [compoundKey("srcA", "q1"), new Set(["d1"])],
    ]);

    expect(
      findOrphanNodes(brain, [disabled], status, sourceIndex, new Set())
    ).toEqual(["d1"]);
  });

  it("does not flag nodes owned by an enabled query that is still running", () => {
    const brain = createGraphologyBrain();
    addNode(brain, "p1");

    const running: NamedQuery = {
      id: "q1",
      handle: "q1",
      producer: { kind: "remote", plan: loadPlan("srcA") },
    };

    const status: Record<string, NamedQueryStatus> = {
      q1: {
        enabled: true,
        materializations: [{ sourceId: "srcA", payload: emptyPayload }],
      },
    };

    const sourceIndex = new Map<string, Set<string>>([
      [compoundKey("srcA", "q1"), new Set(["p1"])],
    ]);

    // Running is threaded in as the runningHandles set (J3), not read from status.
    expect(
      findOrphanNodes(brain, [running], status, sourceIndex, new Set(["q1"]))
    ).toEqual([]);
  });

  it("attributes compound-child buckets to the child id (matching despawn)", () => {
    const brain = createGraphologyBrain();
    addNode(brain, "c1");

    const child: NamedQuery = {
      id: "child1",
      handle: "child1",
      producer: { kind: "remote", plan: loadPlan("srcB") },
    };
    const parent: NamedQuery = {
      id: "parent1",
      handle: "parent1",
      producer: { kind: "compound", op: "union", children: [child] },
    };

    const status: Record<string, NamedQueryStatus> = {
      parent1: { enabled: true },
      child1: {
        enabled: true,
        materializations: [{ sourceId: "srcB", payload: emptyPayload }],
      },
    };

    const sourceIndex = new Map<string, Set<string>>([
      // spawned under the CHILD id, per despawn's compound branch.
      [compoundKey("srcB", "child1"), new Set(["c1"])],
    ]);

    expect(
      findOrphanNodes(brain, [parent], status, sourceIndex, new Set())
    ).toEqual([]);
  });

  it("is empty for a fully-attributed scene", () => {
    const brain = createGraphologyBrain();
    addNode(brain, "a1");

    const q1: NamedQuery = {
      id: "q1",
      handle: "q1",
      producer: { kind: "remote", plan: loadPlan("srcA") },
    };
    const status: Record<string, NamedQueryStatus> = {
      q1: {
        enabled: true,
        materializations: [{ sourceId: "srcA", payload: emptyPayload }],
      },
    };
    const sourceIndex = new Map<string, Set<string>>([
      [compoundKey("srcA", "q1"), new Set(["a1"])],
    ]);

    expect(findOrphanNodes(brain, [q1], status, sourceIndex, new Set())).toEqual(
      []
    );
  });
});
