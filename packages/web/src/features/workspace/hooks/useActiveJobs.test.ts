// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Stub the local-job slice with a controllable fixture.
let legacyJobs: unknown[] = [];
vi.mock("./useJobsRuntime", () => ({
  useJobsRuntime: () => ({ jobs: legacyJobs }),
}));

import { __resetActiveJobsClocksForTest, useActiveJobs } from "./useActiveJobs";

import { VECTOR_HOST } from "@/entities/query/lib/wikidataVectorClient";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useQueryRunStore } from "@/entities/query/store/queryRunStore";
import { useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useSinkErrorStore } from "@/features/scene/graph/simulation/state/sinkErrorStore";
import { useRestoreProgressStore } from "@/features/scene/query-explorer/restoreProgressStore";
import { useSinkStalenessStore } from "@/features/scene/query-explorer/sinkStalenessStore";
import * as backoffGate from "@/shared/api/backoffGate";
import { IMPORTS_SOURCE_ID } from "@/shared/jobs/useLocalJobStore";

const sinkDescriptor = (id: string, sinkId: string) =>
  ({
    id,
    source: "scene",
    params: { sinkId },
  }) as never;

describe("useActiveJobs — read-only RuntimeJob projection (J1)", () => {
  beforeEach(() => {
    legacyJobs = [];
    __resetActiveJobsClocksForTest();
    backoffGate.clearBackoffGateForTest();
    backoffGate.__resetNowForTest();
    useNamedQueryStore.setState({ queries: [], status: {} });
    useQueryRunStore.setState({ runningHandles: {} });
    useSemanticQueryResultStore.getState().clear();
    useSceneDataSourceStore.setState({ attachedSources: new Map() });
    useSinkStalenessStore.getState().clear();
    useRestoreProgressStore.getState().finish();
    useSinkErrorStore.getState().setErrors(new Map());
  });

  afterEach(() => {
    cleanup();
    backoffGate.clearBackoffGateForTest();
    backoffGate.__resetNowForTest();
  });

  it("(1) projects a local wikidata:seed job to kind: import", () => {
    legacyJobs = [
      {
        id: "wikidata:seed:abc",
        type: "wikidata:seed",
        origin: "local",
        scope: { kind: "source", sourceId: "s1" },
        status: "running",
        startedAt: 1000,
      },
    ];
    const { result } = renderHook(() => useActiveJobs("s1"));
    expect(result.current.find((j) => j.id === "wikidata:seed:abc")).toMatchObject({
      kind: "import",
      state: "running",
      target: { type: "source", sourceId: "s1" },
    });
  });

  it("(1) maps wikidata:path / wikidata:expand kinds and legacy status -> RuntimeJob state", () => {
    legacyJobs = [
      {
        id: "j-path",
        type: "wikidata:path",
        origin: "local",
        scope: { kind: "source", sourceId: "s1" },
        status: "running",
        startedAt: 1000,
      },
      {
        id: "j-expand",
        type: "wikidata:expand",
        origin: "local",
        scope: { kind: "source", sourceId: "s1" },
        status: "failed",
        error: { message: "boom", retriable: false },
        startedAt: 900,
        finishedAt: 950,
      },
    ];
    const { result } = renderHook(() => useActiveJobs("s1"));
    expect(result.current.find((j) => j.id === "j-path")).toMatchObject({
      kind: "path",
      state: "running",
    });
    expect(result.current.find((j) => j.id === "j-expand")).toMatchObject({
      kind: "expand",
      state: "error",
      error: { message: "boom", retriable: false },
    });
  });

  it("(2) a running NamedQuery status handle becomes a query-run job with a stamped startedAt", () => {
    useNamedQueryStore.getState().upsert({
      id: "q1",
      handle: "myquery",
      producer: { kind: "generator", gen: "loadAll" } as never,
    });
    useNamedQueryStore.getState().setStatus("myquery", { state: "running" });

    const { result } = renderHook(() => useActiveJobs(null));
    const job = result.current.find(
      (j) => j.target.type === "query" && j.target.handle === "myquery"
    );
    expect(job).toMatchObject({
      kind: "query-run",
      state: "running",
      target: { type: "query", queryId: "q1", handle: "myquery" },
    });
    expect(typeof job?.startedAt).toBe("number");
  });

  it("(2) surfaces status.count as progress.completed while running", () => {
    useNamedQueryStore.getState().upsert({
      id: "q1",
      handle: "counted",
      producer: { kind: "generator", gen: "loadAll" } as never,
    });
    useNamedQueryStore.getState().setStatus("counted", { state: "running", count: 12 });

    const { result } = renderHook(() => useActiveJobs(null));
    const job = result.current.find(
      (j) => j.target.type === "query" && j.target.handle === "counted"
    );
    expect(job?.progress).toEqual({ completed: 12 });
  });

  it("(2) does not surface idle/done NamedQuery statuses as jobs", () => {
    useNamedQueryStore.getState().upsert({
      id: "q2",
      handle: "done-query",
      producer: { kind: "generator", gen: "loadAll" } as never,
    });
    useNamedQueryStore.getState().setStatus("done-query", { state: "done", count: 5 });

    const { result } = renderHook(() => useActiveJobs(null));
    expect(result.current.find((j) => j.target.type === "query")).toBeUndefined();
  });

  it("(3) a 'fetching' sink status becomes a running sink-score job", () => {
    useSemanticQueryResultStore.getState().upsertDescriptor(sinkDescriptor("semantic:sink:sink1", "sink1"));
    useSemanticQueryResultStore
      .getState()
      .setRows("semantic:sink:sink1", [], [{ sourceId: "s1", status: "fetching" } as never]);

    const { result } = renderHook(() => useActiveJobs(null));
    expect(result.current.find((j) => j.target.type === "sink")).toMatchObject({
      kind: "sink-score",
      state: "running",
      target: { type: "sink", sinkQueryId: "sink1" },
    });
  });

  it("(3) an errored sink under an active VECTOR_HOST cooldown becomes throttled with retryAt from the gate", () => {
    backoffGate.__setNowForTest(() => 5_000);
    backoffGate.report(VECTOR_HOST, 30_000, "5xx"); // cooldown clears at 35_000

    useSemanticQueryResultStore.getState().upsertDescriptor(sinkDescriptor("semantic:sink:sink2", "sink2"));
    useSemanticQueryResultStore
      .getState()
      .setRows(
        "semantic:sink:sink2",
        [],
        [{ sourceId: "s1", status: "error", error: "Vector service unavailable" } as never]
      );

    const { result } = renderHook(() => useActiveJobs(null));
    expect(result.current.find((j) => j.target.type === "sink")).toMatchObject({
      kind: "sink-score",
      state: "throttled",
      target: { type: "sink", sinkQueryId: "sink2" },
      error: { message: "Vector service unavailable", retriable: true, retryAt: 35_000 },
    });
  });

  it("(3) an errored sink with NO active cooldown is not surfaced as a job", () => {
    useSemanticQueryResultStore.getState().upsertDescriptor(sinkDescriptor("semantic:sink:sink3", "sink3"));
    useSemanticQueryResultStore
      .getState()
      .setRows("semantic:sink:sink3", [], [{ sourceId: "s1", status: "error", error: "boom" } as never]);

    const { result } = renderHook(() => useActiveJobs(null));
    expect(result.current.find((j) => j.target.type === "sink")).toBeUndefined();
  });

  it("(J2) a LocalJob carrying queryId hides the matching query-run and reads as a query target", () => {
    // A Wikidata seed mints a LocalJob tagged with the NamedQuery id it runs for.
    legacyJobs = [
      {
        id: "wikidata:seed:abc",
        type: "wikidata:seed",
        origin: "local",
        scope: { kind: "source", sourceId: "s1" },
        status: "running",
        startedAt: 1000,
        queryId: "q-seed",
      },
    ];
    // The seed's NamedQuery — its running status would normally emit a second row.
    useNamedQueryStore.getState().upsert({
      id: "q-seed",
      handle: "seedhandle",
      producer: { kind: "generator", gen: "loadAll" } as never,
    });
    useNamedQueryStore.getState().setStatus("seedhandle", { state: "running" });
    // A non-connector query-run (loadAll) with NO covering LocalJob — still emits.
    useNamedQueryStore.getState().upsert({
      id: "q-load",
      handle: "loadhandle",
      producer: { kind: "generator", gen: "loadAll" } as never,
    });
    useNamedQueryStore.getState().setStatus("loadhandle", { state: "running" });

    const { result } = renderHook(() => useActiveJobs("s1"));

    // The covered handle produces NO separate query-run row.
    expect(
      result.current.find(
        (j) => j.kind === "query-run" && j.target.type === "query" && j.target.handle === "seedhandle"
      )
    ).toBeUndefined();
    // The uncovered loadAll query-run still shows.
    expect(
      result.current.find(
        (j) => j.kind === "query-run" && j.target.type === "query" && j.target.handle === "loadhandle"
      )
    ).toBeDefined();
    // The single covering LocalJob reads as the query.
    expect(result.current.find((j) => j.id === "wikidata:seed:abc")).toMatchObject({
      kind: "import",
      target: { type: "query", queryId: "q-seed", handle: "seedhandle" },
    });
    // Exactly ONE row references the seed query.
    expect(
      result.current.filter((j) => j.target.type === "query" && j.target.queryId === "q-seed")
    ).toHaveLength(1);
  });

  it("(J4) a pending sink-staleness count becomes a queued sink-score job carrying the count + an action", () => {
    const flush = vi.fn();
    useSinkStalenessStore.getState().setPending(4, flush);

    const { result } = renderHook(() => useActiveJobs(null));
    const job = result.current.find(
      (j) => j.kind === "sink-score" && j.state === "queued"
    );
    expect(job).toMatchObject({
      kind: "sink-score",
      state: "queued",
      target: { type: "sink" },
      progress: { completed: 4 },
    });
    expect(job?.action?.label).toBeTruthy();

    job?.action?.run();
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it("(J4) emits no staleness job when pendingCount is 0", () => {
    useSinkStalenessStore.getState().clear();
    const { result } = renderHook(() => useActiveJobs(null));
    expect(
      result.current.find((j) => j.kind === "sink-score" && j.state === "queued")
    ).toBeUndefined();
  });

  it("(FU-A2) a failed sink score in sinkErrorStore surfaces as an error sink-score job", () => {
    useSinkErrorStore
      .getState()
      .setErrors(new Map([["sinkE", { message: "score failed" }]]));

    const { result } = renderHook(() => useActiveJobs(null));
    const job = result.current.find(
      (j) => j.target.type === "sink" && j.state === "error"
    );
    expect(job).toMatchObject({
      kind: "sink-score",
      state: "error",
      target: { type: "sink", sinkQueryId: "sinkE" },
      error: { message: "score failed" },
    });
  });

  it("(FU-A2) clears the error job once the sink error leaves the store", () => {
    useSinkErrorStore
      .getState()
      .setErrors(new Map([["sinkE", { message: "score failed" }]]));
    const { result, rerender } = renderHook(() => useActiveJobs(null));
    expect(result.current.find((j) => j.state === "error")).toBeDefined();

    useSinkErrorStore.getState().setErrors(new Map());
    rerender();
    expect(result.current.find((j) => j.target.type === "sink")).toBeUndefined();
  });

  it("(DX22-c) two statuses for the same sink target project to ONE row", () => {
    useSemanticQueryResultStore.getState().upsertDescriptor(sinkDescriptor("semantic:sink:sinkD", "sinkD"));
    useSemanticQueryResultStore
      .getState()
      .setRows("semantic:sink:sinkD", [], [
        { sourceId: "s1", status: "fetching" } as never,
        { sourceId: "s2", status: "fetching" } as never,
      ]);

    const { result } = renderHook(() => useActiveJobs(null));
    expect(result.current.filter((j) => j.target.type === "sink")).toHaveLength(1);
  });

  it("(DX22-b) releases a throttled sink row once the VECTOR_HOST cooldown lapses", () => {
    vi.useFakeTimers();
    let clock = 5_000;
    backoffGate.__setNowForTest(() => clock);
    backoffGate.report(VECTOR_HOST, 3_000, "5xx"); // clears at 8_000

    useSemanticQueryResultStore.getState().upsertDescriptor(sinkDescriptor("semantic:sink:sinkB", "sinkB"));
    useSemanticQueryResultStore
      .getState()
      .setRows("semantic:sink:sinkB", [], [{ sourceId: "s1", status: "error", error: "down" } as never]);

    const { result } = renderHook(() => useActiveJobs(null));
    expect(result.current.find((j) => j.state === "throttled")).toBeDefined();

    // Cooldown lapses; the 1s housekeeping tick re-reads the gate and drops it.
    clock = 9_000;
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(result.current.find((j) => j.target.type === "sink")).toBeUndefined();

    vi.useRealTimers();
  });

  it("(DX21) surfaces a single running restore job with k/n progress while a restore pass is active", () => {
    useRestoreProgressStore.getState().start(4);
    useRestoreProgressStore.getState().tick();

    const { result } = renderHook(() => useActiveJobs(null));
    const restoreJobs = result.current.filter((j) => j.kind === "restore");
    expect(restoreJobs).toHaveLength(1);
    expect(restoreJobs[0]).toMatchObject({
      kind: "restore",
      state: "running",
      target: { type: "restore" },
      progress: { completed: 1, total: 4 },
    });
    expect(restoreJobs[0]?.progress?.message).toBe("Restoring scene… 1/4");
  });

  it("(DX21) emits no restore job when nothing is being restored", () => {
    useRestoreProgressStore.getState().finish();
    const { result } = renderHook(() => useActiveJobs(null));
    expect(result.current.find((j) => j.kind === "restore")).toBeUndefined();
  });

  it("(070) projects an app-level import as an app job with its label, progress, result and note", () => {
    legacyJobs = [
      {
        id: "import:wiki",
        type: "import",
        label: "wiki",
        origin: "local",
        scope: { kind: "source", sourceId: IMPORTS_SOURCE_ID },
        status: "running",
        progress: { completed: 2, total: 10, message: "2 of 10" },
        startedAt: 1000,
      },
      {
        id: "import:repo",
        type: "import",
        label: "repo",
        origin: "local",
        scope: { kind: "source", sourceId: IMPORTS_SOURCE_ID },
        status: "succeeded",
        result: { datasetsCount: 1, nodesCount: 40 },
        note: "1 file was left out.",
        startedAt: 1000,
        finishedAt: 2000,
      },
    ];
    const { result } = renderHook(() => useActiveJobs(null));
    expect(result.current.find((j) => j.id === "import:wiki")).toMatchObject({
      kind: "import",
      state: "running",
      label: "wiki",
      target: { type: "app" },
      progress: { completed: 2, total: 10, message: "2 of 10" },
    });
    expect(result.current.find((j) => j.id === "import:repo")).toMatchObject({
      state: "done",
      label: "repo",
      target: { type: "app" },
      result: { datasetsCount: 1, nodesCount: 40 },
      note: "1 file was left out.",
    });
  });

  it("merges all three sources into one list in a single render", () => {
    legacyJobs = [
      {
        id: "wikidata:seed:abc",
        type: "wikidata:seed",
        origin: "local",
        scope: { kind: "source", sourceId: "s1" },
        status: "running",
        startedAt: 1000,
      },
    ];
    useNamedQueryStore.getState().upsert({
      id: "q1",
      handle: "myquery",
      producer: { kind: "generator", gen: "loadAll" } as never,
    });
    useNamedQueryStore.getState().setStatus("myquery", { state: "running" });
    useSemanticQueryResultStore.getState().upsertDescriptor(sinkDescriptor("semantic:sink:sink1", "sink1"));
    useSemanticQueryResultStore
      .getState()
      .setRows("semantic:sink:sink1", [], [{ sourceId: "s1", status: "fetching" } as never]);

    const { result } = renderHook(() => useActiveJobs("s1"));
    expect(result.current).toHaveLength(3);
    expect(result.current.map((j) => j.kind).sort()).toEqual(["import", "query-run", "sink-score"]);
  });
});
