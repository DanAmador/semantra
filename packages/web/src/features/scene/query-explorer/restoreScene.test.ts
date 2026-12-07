import { beforeEach, describe, expect, it, vi } from "vitest";

import { editAndRerunNamedQuery, retryNamedQuery, runSceneRestore } from "./restoreScene";

import { queryResultNodeIds } from "@/entities/query/lib/queryResultRegistry";
import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import {
  resultIdForNamedQuery,
  type NamedQuery,
} from "@/entities/query/model/namedQuery";
import {
  LOOKUP_LIMIT_DEFAULT,
  remoteResultId,
} from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useQueryRunStore } from "@/entities/query/store/queryRunStore";

const runNamedQueryMock = vi.fn();
const loadAllIntoSceneMock = vi.fn();

vi.mock("@/entities/query/lib/runNamedQuery", () => ({
  runNamedQuery: (...args: unknown[]) => runNamedQueryMock(...args),
  // Mirror the real bounded pool (runNamedQuery.ts) so the restore scheduler's
  // per-connector fan-out behaves faithfully while `runNamedQuery` is stubbed.
  // Inlined here because a vi.mock factory is hoisted above top-level bindings.
  runWithConcurrency: async <T>(
    items: readonly T[],
    concurrency: number,
    run: (item: T, index: number) => Promise<void>
  ): Promise<void> => {
    let cursor = 0;
    const workers = Array.from(
      { length: Math.min(Math.max(1, concurrency), items.length) },
      async () => {
        while (cursor < items.length) {
          const index = cursor;
          cursor += 1;
          await run(items[index]!, index);
        }
      }
    );
    await Promise.all(workers);
  },
}));
vi.mock("@/features/scene/query-explorer/loadAllControls", () => ({
  loadAllIntoScene: (...args: unknown[]) => loadAllIntoSceneMock(...args),
}));
vi.mock("@/entities/brain/store", () => ({
  useGraphStore: { getState: () => ({ brain: {} }) },
}));



/**
 * A restorable connector query: a remote `lookup` bound to `src-1`. The entity
 * (formerly `params.entityId`) and the 1-hop expansion (formerly the
 * `wikidata:expand` source string) are now typed on the operation.
 */
const connectorQuery = (id: string, entityId: string): NamedQuery => ({
  id,
  handle: id.replace(/[^a-z0-9]/gi, "").toLowerCase(),
  origin: "user",
  producer: {
    kind: "remote",
    plan: {
      kind: "remote",
      connectorId: "wikidata",
      sourceId: "src-1",
      sourceName: "Wikidata",
      operation: {
        kind: "lookup",
        entity: { id: entityId, label: entityId },
        depth: 1,
        direction: "both",
        limit: LOOKUP_LIMIT_DEFAULT,
      },
    },
  },
});

describe("runSceneRestore", () => {
  beforeEach(() => {
    runNamedQueryMock.mockReset().mockResolvedValue({ resultId: "r", count: 1 });
    loadAllIntoSceneMock.mockReset().mockResolvedValue(undefined);
    useNamedQueryStore.getState().clear();
    // Run-state is a separate ephemeral store; reset it so a prior test's
    // `markRunning` can't leak into the next test's idempotency guard.
    useQueryRunStore.setState({ runningHandles: {} });
  });

  it("runs every restorable query (bounded per-connector pool), preserving dispatch order", async () => {
    const qa = connectorQuery("wikidata:expand:Q1", "Q1");
    const qb = connectorQuery("wikidata:expand:Q2", "Q2");
    const qc = connectorQuery("wikidata:expand:Q3", "Q3");
    useNamedQueryStore.getState().setAll([qa, qb, qc]);

    await runSceneRestore();

    expect(runNamedQueryMock).toHaveBeenCalledTimes(3);
    const orderedIds = runNamedQueryMock.mock.calls.map(
      ([nq]) => (nq as NamedQuery).id
    );
    expect(orderedIds).toEqual([qa.id, qb.id, qc.id]);
  });

  it("runs persisted remote expansions that are nested by provenance", async () => {
    const root = connectorQuery("wikidata:seed:Q1", "Q1");
    const expansion = {
      ...connectorQuery("wikidata:expand:Q2", "Q2"),
      parentId: root.id,
    };
    useNamedQueryStore.getState().setAll([root, expansion]);

    await runSceneRestore();

    const ranIds = runNamedQueryMock.mock.calls.map(
      ([nq]) => (nq as NamedQuery).id
    );
    expect(ranIds).toEqual([root.id, expansion.id]);
  });

  it("skips queries already done or running (idempotent second pass)", async () => {
    const qa = connectorQuery("wikidata:expand:Q1", "Q1");
    const qb = connectorQuery("wikidata:expand:Q2", "Q2");
    useNamedQueryStore.getState().setAll([qa, qb]);
    // "done" is now derived from registered materializations/results, not a
    // `state` field — give qa a materialization so the idempotency guard skips it.
    useNamedQueryStore.getState().setStatus(qa.handle, {
      state: "done",
      count: 5,
      materializations: [
        { sourceId: "src-1", payload: { nodes: [], links: [] } as never },
      ],
    });

    await runSceneRestore();

    const ranIds = runNamedQueryMock.mock.calls.map(
      ([nq]) => (nq as NamedQuery).id
    );
    expect(ranIds).toEqual([qb.id]);
  });

  it("force re-runs every query even when already done (import always re-executes)", async () => {
    const qa = connectorQuery("wikidata:expand:Q1", "Q1");
    const qb = connectorQuery("wikidata:expand:Q2", "Q2");
    useNamedQueryStore.getState().setAll([qa, qb]);
    useNamedQueryStore.getState().setStatus(qa.handle, { state: "done", count: 5 });
    useNamedQueryStore.getState().setStatus(qb.handle, { state: "done", count: 3 });

    await runSceneRestore({ force: true });

    const ranIds = runNamedQueryMock.mock.calls.map(
      ([nq]) => (nq as NamedQuery).id
    );
    expect(ranIds).toEqual([qa.id, qb.id]);
  });

  it("isolates a failing query without blocking the rest", async () => {
    const qa = connectorQuery("wikidata:expand:Q1", "Q1");
    const qb = connectorQuery("wikidata:expand:Q2", "Q2");
    useNamedQueryStore.getState().setAll([qa, qb]);
    runNamedQueryMock
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValue({ resultId: "r", count: 1 });

    await runSceneRestore();

    expect(runNamedQueryMock).toHaveBeenCalledTimes(2);
    // Error is now derived from `status.error` (run-state `state` is gone).
    expect(useNamedQueryStore.getState().status[qa.handle]?.error).toBeTruthy();
    expect(useQueryRunStore.getState().isRunning(qa.handle)).toBe(false);
  });

  // PG4 side effect, pinned deliberately: the "running" write carries no
  // `materializations`, so it used to re-derive an empty result and blank the row
  // for the whole flight. The result plane now holds the prior result until the
  // re-run replaces it, so a re-running row no longer flashes zero.
  it("keeps the previous result registered while a re-run is in flight", async () => {
    const root = connectorQuery("wikidata:expand:Q1", "Q1");
    useNamedQueryStore.getState().setAll([root]);
    const resultId = resultIdForNamedQuery(root);
    queryResultRegistry.register({
      kind: "pipeline",
      resultId,
      nodeIds: new Set(["src-1:Q1"]),
    });
    // An all-in-scene run: a real count with a defined-but-empty respawn claim.
    useNamedQueryStore.getState().setStatus(root.handle, {
      state: "done",
      count: 1,
      enabled: true,
      materializations: [],
    });

    let idsDuringRun: string[] | undefined;
    runNamedQueryMock.mockImplementation(() => {
      idsDuringRun = [...queryResultNodeIds(resultId)];
      return Promise.resolve({ resultId, count: 1 });
    });

    await runSceneRestore({ force: true });

    expect(idsDuringRun).toEqual(["src-1:Q1"]);
  });

  it("stops early when cancelled between queries", async () => {
    const qa = connectorQuery("wikidata:expand:Q1", "Q1");
    const qb = connectorQuery("wikidata:expand:Q2", "Q2");
    useNamedQueryStore.getState().setAll([qa, qb]);
    let calls = 0;
    runNamedQueryMock.mockImplementation(() => {
      calls += 1;
      return Promise.resolve({ resultId: "r", count: 1 });
    });

    // Cancel after the first query runs.
    await runSceneRestore({ shouldCancel: () => calls >= 1 });

    expect(runNamedQueryMock).toHaveBeenCalledTimes(1);
  });
});

describe("retryNamedQuery (DX11)", () => {
  beforeEach(() => {
    runNamedQueryMock.mockReset().mockResolvedValue({ resultId: "r", count: 1 });
    useNamedQueryStore.getState().clear();
    useQueryRunStore.setState({ runningHandles: {} });
  });

  it("re-dispatches an errored query through the normal run path, clearing the error state", async () => {
    const qa = connectorQuery("wikidata:expand:Q1", "Q1");
    useNamedQueryStore.getState().setAll([qa]);
    useNamedQueryStore.getState().setStatus(qa.handle, { state: "error", error: "boom" });

    await retryNamedQuery(qa.id);

    expect(runNamedQueryMock).toHaveBeenCalledTimes(1);
    expect((runNamedQueryMock.mock.calls[0]![0] as NamedQuery).id).toBe(qa.id);
    const status = useNamedQueryStore.getState().status[qa.handle];
    // Run-state `state` is stripped; the surviving signal is that the error string is gone.
    expect(status?.error).toBeUndefined();
  });

  it("makes an explicitly resumed disabled query durable before dispatch", async () => {
    const qa = { ...connectorQuery("wikidata:expand:Q1", "Q1"), enabled: false };
    useNamedQueryStore.getState().setAll([qa]);

    await retryNamedQuery(qa.id);

    expect(runNamedQueryMock).toHaveBeenCalledTimes(1);
    expect(useNamedQueryStore.getState().queries[0]?.enabled).toBe(true);
  });

  it("stamps error again when the retry itself fails", async () => {
    const qa = connectorQuery("wikidata:expand:Q1", "Q1");
    useNamedQueryStore.getState().setAll([qa]);
    useNamedQueryStore.getState().setStatus(qa.handle, { state: "error", error: "boom" });
    runNamedQueryMock.mockRejectedValueOnce(new Error("still down"));

    await retryNamedQuery(qa.id);

    expect(useNamedQueryStore.getState().status[qa.handle]?.error).toBeTruthy();
  });

  it("no-ops when the query is already running", async () => {
    const qa = connectorQuery("wikidata:expand:Q1", "Q1");
    useNamedQueryStore.getState().setAll([qa]);
    // Running lives in the ephemeral run store, routed via setStatus.
    useNamedQueryStore.getState().setStatus(qa.handle, { state: "running" });

    await retryNamedQuery(qa.id);

    expect(runNamedQueryMock).not.toHaveBeenCalled();
  });

  it("no-ops when the query id is unknown", async () => {
    await retryNamedQuery("does-not-exist");
    expect(runNamedQueryMock).not.toHaveBeenCalled();
  });
});

describe("editAndRerunNamedQuery", () => {
  beforeEach(() => {
    runNamedQueryMock.mockReset().mockResolvedValue({ resultId: "r", count: 1 });
    useNamedQueryStore.getState().clear();
    useQueryRunStore.setState({ runningHandles: {} });
  });

  it("runs the replacement before its enabled dependents", async () => {
    const root = connectorQuery("wikidata:expand:Q1", "Q1");
    const dependent: NamedQuery = {
      id: "derived:Q1",
      handle: "derivedq1",
      producer: {
        kind: "pipeline",
        source: { kind: "byQueryResult", queryId: remoteResultId(root.id) },
        effectors: [],
      },
    };
    useNamedQueryStore.getState().setAll([root, dependent]);

    await editAndRerunNamedQuery({
      ...root,
      producer: connectorQuery(root.id, "Q2").producer,
    });

    expect(runNamedQueryMock.mock.calls.map(([query]) => (query as NamedQuery).id)).toEqual([
      root.id,
      dependent.id,
    ]);
    expect(useQueryRunStore.getState().isRunning(root.handle)).toBe(false);
    expect(useQueryRunStore.getState().isRunning(dependent.handle)).toBe(false);
  });

  it("persists a disabled edit without implicitly running it", async () => {
    const root = { ...connectorQuery("wikidata:expand:Q1", "Q1"), enabled: false };
    useNamedQueryStore.getState().setAll([root]);

    await editAndRerunNamedQuery({
      ...root,
      producer: connectorQuery(root.id, "Q2").producer,
    });

    expect(runNamedQueryMock).not.toHaveBeenCalled();
    expect(useNamedQueryStore.getState().queries[0]?.enabled).toBe(false);
  });

  it("marks disabled dependents stale without running them", async () => {
    const root = connectorQuery("wikidata:expand:Q1", "Q1");
    const dependent: NamedQuery = {
      id: "derived:Q1", handle: "derivedq1", enabled: false,
      producer: { kind: "pipeline", source: { kind: "byQueryResult", queryId: remoteResultId(root.id) }, effectors: [] },
    };
    useNamedQueryStore.getState().setAll([root, dependent]);

    await editAndRerunNamedQuery(connectorQuery(root.id, "Q2"));

    expect(runNamedQueryMock.mock.calls.map(([query]) => (query as NamedQuery).id)).toEqual([root.id]);
    expect(useNamedQueryStore.getState().status[dependent.handle]).toMatchObject({ stale: true, enabled: false });
  });

  it("keeps an old materialization when a replacement fetch fails", async () => {
    const root = connectorQuery("wikidata:expand:Q1", "Q1");
    useNamedQueryStore.getState().setAll([root]);
    const materializations = [{ sourceId: "src-1", payload: { nodes: [], links: [] } as never }];
    useNamedQueryStore.getState().setStatus(root.handle, { enabled: true, materializations });
    runNamedQueryMock.mockRejectedValueOnce(new Error("offline"));

    await editAndRerunNamedQuery(connectorQuery(root.id, "Q2"));

    expect(useNamedQueryStore.getState().status[root.handle]).toMatchObject({ materializations, stale: true, error: "offline" });
    // The replacement DEFINITION still persists (the plan now names Q2) even
    // though its fetch failed — that is what `stale` marks.
    expect(useNamedQueryStore.getState().queries[0]?.producer).toMatchObject({
      kind: "remote",
      plan: { operation: { kind: "lookup", entity: { id: "Q2" } } },
    });
  });

  // PG4 side effect, pinned deliberately: a failed edit-rerun of an all-in-scene
  // query writes an error status whose respawn claim is empty. That used to erase
  // the registered result, so a failed re-run emptied the row on top of reporting
  // the error. The prior result now survives the failure, which is what `stale`
  // means: the definition moved on, the last good result is still what is shown.
  it("keeps the previous result registered when a replacement fetch fails", async () => {
    const root = connectorQuery("wikidata:expand:Q1", "Q1");
    useNamedQueryStore.getState().setAll([root]);
    const resultId = resultIdForNamedQuery(root);
    queryResultRegistry.register({
      kind: "pipeline",
      resultId,
      nodeIds: new Set(["src-1:Q1"]),
    });
    useNamedQueryStore.getState().setStatus(root.handle, {
      state: "done",
      count: 1,
      enabled: true,
      materializations: [],
    });
    runNamedQueryMock.mockRejectedValueOnce(new Error("offline"));

    await editAndRerunNamedQuery(connectorQuery(root.id, "Q2"));

    expect([...queryResultNodeIds(resultId)]).toEqual(["src-1:Q1"]);
    expect(useNamedQueryStore.getState().status[root.handle]).toMatchObject({
      stale: true,
      error: "offline",
    });
  });
});
