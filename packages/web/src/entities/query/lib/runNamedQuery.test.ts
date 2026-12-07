import { beforeEach, describe, expect, it, vi } from "vitest";

// Mock the remote execution seam so remote children run without a network and we can assert
// on the signal threaded into them, and the scene store so the commit is observable.
const executeRemoteQueryMock = vi.fn();
vi.mock("./remoteQueryExecutor", () => ({
  executeRemoteQuery: (...args: unknown[]) => executeRemoteQueryMock(...args),
}));

const spawnSubgraphMock =
  vi.fn<(sourceId: string, queryId: string, payload: unknown) => Promise<void>>();
vi.mock("@/entities/source/sceneDataSourceStore", () => ({
  useSceneDataSourceStore: {
    getState: () => ({ spawnSubgraph: spawnSubgraphMock }),
  },
}));

import { queryResultNodeIds } from "./queryResultRegistry";
import { queryResultRegistry } from "./queryResultRegistryStore";
import { runNamedQuery } from "./runNamedQuery";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import {
  registerConnectors,
  type ConnectorDefinition,
} from "@/entities/query/model/connector";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import {
  resultIdForNamedQuery,
  statusIsDone,
} from "@/entities/query/model/namedQuery";
import type {
  RemoteQueryPlan,
  RemoteQueryResult,
} from "@/entities/query/model/remoteQuery";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useQueryRunStore } from "@/entities/query/store/queryRunStore";

const remotePathPlan = (): RemoteQueryPlan => ({
  kind: "remote",
  connectorId: "wikidata",
  sourceId: "src-wd",
  sourceName: "Wikidata",
  operation: {
    kind: "path",
    sources: [{ id: "Q1", label: "Q1" }],
    targets: [{ id: "Q2", label: "Q2" }],
  },
});

const remoteResult = (
  overrides: Partial<RemoteQueryResult> = {}
): RemoteQueryResult => ({
  descriptor: { id: "d", plan: remotePathPlan() },
  payload: { nodes: [], links: [] },
  inSceneIds: new Set<string>(),
  materializableIds: new Set<string>(),
  ...overrides,
});

const connectorPathChild = (id: string): NamedQuery => ({
  id,
  handle: id,
  producer: { kind: "remote", plan: remotePathPlan() },
});

const remoteLookupQuery = (id: string, entityId: string): NamedQuery => ({
  id,
  handle: id,
  producer: {
    kind: "remote",
    plan: {
      ...remotePathPlan(),
      operation: {
        kind: "lookup",
        entity: { id: entityId, label: entityId },
        depth: 0,
        direction: "both",
        limit: LOOKUP_LIMIT_DEFAULT,
      },
    },
  },
});

/**
 * A stub registered under the real `wikidata` id so `runNamedQuery`'s remote
 * branch resolves an owner for its CR10 `onMaterialize` hook. `executeRemoteQuery`
 * itself is mocked above, so none of these methods are reached by the executor.
 */
const onMaterializeMock = vi.fn();
const stubWikidata: ConnectorDefinition = {
  id: "wikidata",
  label: "Wikidata (test stub)",
  materialization: "client-fetch",
  defaultSceneEntry: "none",
  capabilities: new Set(["path"]),
  ownsNode: () => false,
  executeRemoteQuery: () => Promise.reject(new Error("executor is mocked")),
  supportsRemoteOperation: (operation) => operation === "path",
  onMaterialize: (result) => onMaterializeMock(result),
};
registerConnectors([stubWikidata]);

const brain = {
  topologyVersion: 0,
  graph: {
    hasNode: (id: string) => ["n1", "n2", "n3"].includes(id),
  },
} as unknown as GraphologyBrain;

describe("runNamedQuery", () => {
  beforeEach(() => {
    queryResultRegistry.clear();
    useNamedQueryStore.getState().clear();
    executeRemoteQueryMock.mockReset();
    executeRemoteQueryMock.mockResolvedValue(remoteResult());
    spawnSubgraphMock.mockReset();
    spawnSubgraphMock.mockResolvedValue(undefined);
    onMaterializeMock.mockReset();
  });

  it("a run aborted before its turn at the commit funnel commits and registers nothing", async () => {
    const controller = new AbortController();
    executeRemoteQueryMock.mockImplementation(async () => {
      controller.abort();
      return remoteResult({ materializableIds: new Set(["n9"]) });
    });
    await expect(
      runNamedQuery(connectorPathChild("late"), { brain, sourceId: "src-wd", signal: controller.signal })
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(spawnSubgraphMock).not.toHaveBeenCalled();
    expect(onMaterializeMock).not.toHaveBeenCalled();
    expect(queryResultNodeIds(resultIdForNamedQuery(connectorPathChild("late"))).size).toBe(0);
  });

  it("forwards deps.signal into executeRemoteQuery for a remote producer (S6)", async () => {
    const signal = new AbortController().signal;
    await runNamedQuery(connectorPathChild("cq"), {
      brain,
      sourceId: "src-wd",
      signal,
    });
    expect(executeRemoteQueryMock).toHaveBeenCalledWith(
      { id: "cq", plan: remotePathPlan() },
      { signal }
    );
  });

  it("aborting stops further compound children from starting (S6)", async () => {
    const controller = new AbortController();
    executeRemoteQueryMock.mockImplementation(
      async (_descriptor: unknown, opts?: { signal?: AbortSignal }) => {
        // The first child triggers the cancel; subsequent children must not start.
        controller.abort();
        if (opts?.signal?.aborted) {
          throw Object.assign(new Error("Aborted"), { name: "AbortError" });
        }
        return remoteResult();
      }
    );

    const parent: NamedQuery = {
      id: "parent-multi",
      handle: "parentmulti",
      producer: {
        kind: "compound",
        op: "union",
        concurrency: 1, // serial so "further children" is well-defined
        children: ["c1", "c2", "c3", "c4"].map(connectorPathChild),
      },
    };

    await runNamedQuery(parent, {
      brain,
      sourceId: "src-wd",
      signal: controller.signal,
    }).catch(() => {
      // Compound throws when every child failed/was skipped; the count is what matters.
    });

    // Only the first child ever reached the connector; the rest were skipped.
    expect(executeRemoteQueryMock).toHaveBeenCalledTimes(1);
  });

  it("runs a compound union query and registers the parent result as the child union", async () => {
    const childA: NamedQuery = {
      id: "child-a",
      handle: "childa",
      producer: {
        kind: "pipeline",
        source: { kind: "byId", ids: ["n1", "n2"] },
        effectors: [],
      },
    };
    const childB: NamedQuery = {
      id: "child-b",
      handle: "childb",
      producer: {
        kind: "pipeline",
        source: { kind: "byId", ids: ["n2", "n3"] },
        effectors: [],
      },
    };
    const parent: NamedQuery = {
      id: "parent",
      handle: "parent",
      producer: {
        kind: "compound",
        op: "union",
        concurrency: 2,
        children: [childA, childB],
      },
    };

    const result = await runNamedQuery(parent, { brain, sourceId: "src-1" });

    expect(result).toEqual({
      resultId: resultIdForNamedQuery(parent),
      count: 3,
    });
    expect([...queryResultNodeIds(result.resultId)].sort()).toEqual(["n1", "n2", "n3"]);
    expect(useNamedQueryStore.getState().status.parent).toMatchObject({
      count: 3,
      enabled: true,
    });
  });

  // Compound children live inside the parent's producer, not in `namedQueryStore.queries`, so
  // without an explicit child terminal here the child handle leaks as forever "running".
  it("writes each successful compound child's terminal so no child handle leaks as running", async () => {
    executeRemoteQueryMock.mockResolvedValue(remoteResult());
    const child = connectorPathChild("expand-child");
    const parent: NamedQuery = {
      id: "parent-terminal",
      handle: "parentterminal",
      producer: {
        kind: "compound",
        op: "union",
        children: [child],
      },
    };

    await runNamedQuery(parent, { brain, sourceId: "src-1" });

    // The run signal is ephemeral: "done" routes through setStatus to clearRunning and is
    // stripped from the stored record, so the contract to pin is the run-store clear plus enabled.
    expect(useQueryRunStore.getState().isRunning(child.handle)).toBe(false);
    expect(useNamedQueryStore.getState().status[child.handle]).toMatchObject({
      enabled: true,
    });
  });

  describe("remote producer commit", () => {
    it("spawns the payload, stamps CR10 provenance via the owning connector, and records the respawn claim", async () => {
      const payload = { nodes: [{ id: "n9", label: "N9", type: "Thing" }], links: [] };
      const result = remoteResult({ payload, materializableIds: new Set(["n9"]) });
      executeRemoteQueryMock.mockResolvedValue(result);

      const run = await runNamedQuery(connectorPathChild("remote-1"), {
        brain,
        sourceId: "ignored-legacy-fallback",
      });

      // The plan's own sourceId wins over deps.sourceId — a remote producer is
      // bound to the source its plan names, not to the caller's fallback.
      expect(spawnSubgraphMock).toHaveBeenCalledWith("src-wd", "remote-1", payload);
      expect(onMaterializeMock).toHaveBeenCalledWith(result);
      expect(run.count).toBe(1);
      // The cached payload IS the respawn source for a toggle-off/on cycle.
      expect(useNamedQueryStore.getState().status["remote-1"]).toMatchObject({
        count: 1,
        enabled: true,
        materializations: [{ sourceId: "src-wd", payload }],
      });
    });

    // DX24: an all-already-in-scene payload completed — it just had nothing to
    // spawn. It must store a DEFINED-but-empty array (the `statusIsDone` marker)
    // rather than a claim a later toggle-off could remove.
    it("records a defined-but-empty claim when the payload is entirely already in scene (DX24)", async () => {
      executeRemoteQueryMock.mockResolvedValue(
        remoteResult({
          inSceneIds: new Set(["already-here"]),
          materializableIds: new Set(),
        })
      );

      await runNamedQuery(connectorPathChild("remote-2"), { brain, sourceId: "src-wd" });

      const status = useNamedQueryStore.getState().status["remote-2"];
      expect(status?.materializations).toEqual([]);
      expect(statusIsDone(status)).toBe(true);
    });

    /**
     * PG4. The Scene Queries row reads its count off the result plane
     * (`useQueryRegistry` → `queryResultNodeIds`), not off `status.count`. A run
     * registers its resolved set, and the status write that follows re-derives
     * that set from the respawn claim — which is deliberately empty when nothing
     * new was spawned (DX24) — so a lookup that resolved entirely to nodes
     * already on screen was left registered as zero nodes.
     */
    it("keeps a lookup's result set when the entity is already in the scene (PG4)", async () => {
      const store = useNamedQueryStore.getState();
      const nodeId = "src-wd:Q1";
      const payload = { nodes: [{ id: nodeId, label: "Q1", type: "Thing" }], links: [] };

      // 1. A path result seeds the entity into the scene.
      const seedQuery = connectorPathChild("path-seed");
      store.upsert(seedQuery);
      executeRemoteQueryMock.mockResolvedValue(
        remoteResult({ payload, materializableIds: new Set([nodeId]) })
      );
      await runNamedQuery(seedQuery, { brain, sourceId: "src-wd" });

      // 2. A lookup for the SAME entity now resolves entirely to what is present.
      const lookupQuery = remoteLookupQuery("lookup-same", "Q1");
      store.upsert(lookupQuery);
      executeRemoteQueryMock.mockResolvedValue(
        remoteResult({
          payload,
          inSceneIds: new Set([nodeId]),
          materializableIds: new Set(),
        })
      );
      const run = await runNamedQuery(lookupQuery, { brain, sourceId: "src-wd" });

      expect(run.count).toBe(1);
      expect([...queryResultNodeIds(run.resultId)]).toEqual([nodeId]);
    });

    // The other half of PG4: nothing found is still honestly nothing.
    it("still reports zero for a lookup that genuinely resolves nothing (PG4)", async () => {
      const store = useNamedQueryStore.getState();
      const lookupQuery = remoteLookupQuery("lookup-empty", "Q404");
      store.upsert(lookupQuery);
      executeRemoteQueryMock.mockResolvedValue(remoteResult());

      const run = await runNamedQuery(lookupQuery, { brain, sourceId: "src-wd" });

      expect(run.count).toBe(0);
      expect(queryResultNodeIds(run.resultId).size).toBe(0);
    });

    // L2: fetches race, commits do not. Two independent remote queries ingesting
    // concurrently would let the coalesced projection reconcile observe a
    // half-applied burst (`assertTopologyVersionSynced` trips).
    it("funnels concurrent commits so two spawns never interleave (L2)", async () => {
      const order: string[] = [];
      spawnSubgraphMock.mockImplementation(async (_sourceId, queryId) => {
        order.push(`enter:${queryId}`);
        await new Promise((resolve) => setTimeout(resolve, 0));
        order.push(`exit:${queryId}`);
      });
      executeRemoteQueryMock.mockResolvedValue(
        remoteResult({ materializableIds: new Set(["n1"]) })
      );

      await Promise.all([
        runNamedQuery(connectorPathChild("f1"), { brain, sourceId: "src-wd" }),
        runNamedQuery(connectorPathChild("f2"), { brain, sourceId: "src-wd" }),
      ]);

      // Whichever commit wins the funnel, it must fully exit before the next
      // enters — the failure mode is enter/enter/exit/exit.
      expect(order).toHaveLength(4);
      expect(order[1]).toBe(order[0]!.replace("enter:", "exit:"));
      expect(order[3]).toBe(order[2]!.replace("enter:", "exit:"));
    });
  });
});
