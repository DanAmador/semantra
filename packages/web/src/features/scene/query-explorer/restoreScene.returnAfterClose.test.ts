import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), loading: vi.fn() }),
}));

import { runSceneRestore } from "./restoreScene";

import { useGraphStore } from "@/entities/brain/store";
import { attachSourceCommand } from "@/entities/query/command/attachSourceCommand";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { parseRemoteQuery } from "@/entities/query/command/text/parseRemoteQuery";
import type { QueryTextContext } from "@/entities/query/command/text/queryTextTypes";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { importedConnector } from "@/entities/query/lib/importedConnector";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { planFor, proposalForPlan, remoteHostForSource } from "@/entities/query/lib/remoteHost";
import { statusIsDone, type NamedQuery } from "@/entities/query/model/namedQuery";
import type { RemoteQueryPlan } from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useQueryRunStore } from "@/entities/query/store/queryRunStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useRestoreProgressStore } from "@/features/scene/query-explorer/restoreProgressStore";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { queryClient } from "@/shared/api/queryClient";

/**
 * #61 / audit F03, reproduced live 2026-09-27 (screenshot r3-reopened-after-close.png):
 * Scene -> Datasets -> "Close scene session" -> Scene shows the empty first-visit card
 * while Scene Queries still lists the queries with their old counts.
 *
 * Root cause: `closeSession` empties the graph and the source bindings but keeps every
 * query definition AND its run status. On reopen, `runSceneRestore` treats a `done`
 * status as "already materialized" and skips it, so nothing comes back.
 *
 * Uses the in-memory imported sample so the test needs no network.
 */
const SAMPLE_TEXT = readFileSync(
  new URL("../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url),
  "utf8",
);

const openSampleWithTwoQueries = async () => {
  const source = importedConnector.fileImport.importFile({
    name: "obsidian-library-linker.graph.json",
    text: SAMPLE_TEXT,
  });
  const binding = { sourceId: source.sourceId, sourceName: source.sourceName, connectorId: importedConnector.id };
  await runQueryCommand(attachSourceCommand(binding));
  // Query 1: the whole file (its payload is materialized by this query).
  const host = remoteHostForSource(binding, "load")!;
  await runQueryCommand({ family: "remote", proposal: proposalForPlan(planFor(host, { kind: "load" }), "Load sample") });
  // Query 2: a lookup + its neighbours, whose nodes were already on screen when it ran.
  const context: QueryTextContext = {
    knownKinds: [],
    entities: [],
    selectedNodeIds: [],
    selectedEdgeKeys: [],
    dataSources: [{ ...binding, attached: true }],
    activeSourceId: source.sourceId,
  };
  const lookup = await parseRemoteQuery("find BibleEpubImportService depth 1", context);
  await runQueryCommand({ family: "remote", proposal: lookup! });
  return source;
};

const graphOrder = () => useGraphStore.getState().brain.graph.order;

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("#61 return after closing the scene", () => {
  it("re-materializes every enabled query the Queries panel still lists", async () => {
    await openSampleWithTwoQueries();
    expect(graphOrder()).toBe(393);
    expect(useNamedQueryStore.getState().queries.filter((q) => q.producer.kind === "remote")).toHaveLength(2);

    useSceneSessionStore.getState().closeSession();
    // The repro state: nothing on screen, both queries still listed as done.
    expect(graphOrder()).toBe(0);
    expect(useNamedQueryStore.getState().queries.filter((q) => q.producer.kind === "remote")).toHaveLength(2);

    await runSceneRestore();

    expect(graphOrder()).toBe(393);
  });

  it("re-materializes from each query's own cached payload, without asking the connector again", async () => {
    await openSampleWithTwoQueries();
    useSceneSessionStore.getState().closeSession();
    const execute = vi.spyOn(importedConnector, "executeRemoteQuery");
    queryClient.clear();

    await runSceneRestore();

    expect(graphOrder()).toBe(393);
    expect(execute).not.toHaveBeenCalled();
  });

  it("still leaves alone a done query whose nodes are on screen (no needless re-run)", async () => {
    await openSampleWithTwoQueries();
    const execute = vi.spyOn(importedConnector, "executeRemoteQuery");

    await runSceneRestore();

    expect(execute).not.toHaveBeenCalled();
    expect(graphOrder()).toBe(393);
  });
});

/** A tiny in-memory file: `n` nodes named `${stem}-0..n-1`, chained by links. */
const importTiny = (stem: string, n = 2) =>
  importedConnector.fileImport.importFile({
    name: `${stem}.json`,
    text: JSON.stringify({
      nodes: Array.from({ length: n }, (_, i) => ({ id: `${stem}-${i}`, label: `${stem} ${i}` })),
      links: Array.from({ length: n - 1 }, (_, i) => ({ source: `${stem}-${i}`, target: `${stem}-${i + 1}`, relation: "next" })),
    }),
  });

const loadPlan = (source: { sourceId: string; sourceName: string }): RemoteQueryPlan => ({
  kind: "remote",
  connectorId: importedConnector.id,
  sourceId: source.sourceId,
  sourceName: source.sourceName,
  operation: { kind: "load" },
});

const loadQuery = (id: string, source: { sourceId: string; sourceName: string }): NamedQuery => ({
  id,
  handle: id.replace(/[^a-z0-9]/gi, "").toLowerCase(),
  label: `Load ${source.sourceName}`,
  origin: "user",
  enabled: true,
  producer: { kind: "remote", plan: loadPlan(source) },
});

/** Per-source gates so a test decides when each connector fetch returns. */
const gateFetches = () => {
  const gates = new Map<string, () => void>();
  const original = importedConnector.executeRemoteQuery.bind(importedConnector);
  const spy = vi.spyOn(importedConnector, "executeRemoteQuery").mockImplementation(async (plan) => {
    await new Promise<void>((resolve) => gates.set(plan.sourceId, resolve));
    return original(plan);
  });
  const release = async (sourceId: string) => {
    await vi.waitFor(() => expect(gates.has(sourceId)).toBe(true));
    gates.get(sourceId)!();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { spy, release };
};

describe("#61 fix round: overlapping restores (StrictMode double-invoked layout effect)", () => {
  it("a cancelled first run finishing early does not end the second run's restore", async () => {
    const [a, b, c] = [importTiny("alpha"), importTiny("bravo"), importTiny("charlie")];
    for (const [id, source] of [["q:a", a], ["q:b", b], ["q:c", c]] as const) {
      useNamedQueryStore.getState().upsert(loadQuery(id, source));
    }
    const { release } = gateFetches();

    // StrictMode: run #1 mounts, is cleaned up (cancelled) and run #2 mounts, all
    // before run #1's first await settles. Run #1 already dispatched two queries
    // (pool concurrency 2); run #2 picks up the third.
    let cancelledFirst = false;
    const first = runSceneRestore({ shouldCancel: () => cancelledFirst });
    cancelledFirst = true;
    const second = runSceneRestore({ shouldCancel: () => false });
    expect(useRestoreProgressStore.getState().active).toBe(true);

    await release(a.sourceId);
    await release(b.sourceId);
    await first;
    // Run #1 is over, but run #2 still has charlie in flight: still restoring.
    expect(useRestoreProgressStore.getState().active).toBe(true);

    await release(c.sourceId);
    await second;
    expect(useRestoreProgressStore.getState().active).toBe(false);
    expect(graphOrder()).toBe(6);
  });
});

describe("#61 fix round: a compound comes back child by child", () => {
  it("respawns the cached child, re-runs the uncached one, and is done only when both are back", async () => {
    const [cached, uncached] = [importTiny("cached", 3), importTiny("uncached", 2)];
    const compound: NamedQuery = {
      id: "compound:mixed",
      handle: "compoundmixed",
      label: "Both files",
      origin: "user",
      enabled: true,
      producer: {
        kind: "compound",
        op: "union",
        children: [loadQuery("child:cached", cached), loadQuery("child:uncached", uncached)],
      },
    };
    useNamedQueryStore.getState().upsert(compound);
    await runSceneRestore({ force: true });
    expect(graphOrder()).toBe(5);

    // The legacy shape the reviewer found: one child never recorded its own payload.
    const store = useNamedQueryStore.getState();
    store.setStatus("childuncached", { ...store.status["childuncached"], materializations: [] });
    useSceneSessionStore.getState().closeSession();
    expect(graphOrder()).toBe(0);

    const execute = vi.spyOn(importedConnector, "executeRemoteQuery");
    queryClient.clear();
    await runSceneRestore();

    expect(graphOrder()).toBe(5);
    // Only the child without a cached payload asked its connector again.
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[0].sourceId).toBe(uncached.sourceId);
    // Done = a recorded result, no error, not running (the run state lives in the run store).
    const parent = useNamedQueryStore.getState().status["compoundmixed"];
    expect(statusIsDone(parent)).toBe(true);
    expect(parent?.error).toBeUndefined();
    expect(useQueryRunStore.getState().isRunning("compoundmixed")).toBe(false);
  });
});

describe("#61 fix round: minors", () => {
  it("marks the restore pending before its first await, even when a source must be dropped first", async () => {
    const gone = importTiny("gone");
    const kept = importTiny("kept");
    useNamedQueryStore.getState().upsert(loadQuery("q:gone", gone));
    useNamedQueryStore.getState().upsert(loadQuery("q:kept", kept));
    useImportedDatasetStore.getState().remove(gone.sourceId);

    const pending = runSceneRestore();
    expect(useRestoreProgressStore.getState().active).toBe(true);
    await pending;
    expect(useRestoreProgressStore.getState().active).toBe(false);
    expect(graphOrder()).toBe(2);
  });

  it("re-evaluates a compound with no remote child locally (a Query folder)", async () => {
    const kept = importTiny("kept");
    useNamedQueryStore.getState().upsert(loadQuery("q:kept", kept));
    const folder: NamedQuery = {
      id: "group:local",
      handle: "grouplocal",
      label: "Folder",
      origin: "user",
      enabled: true,
      producer: {
        kind: "compound",
        op: "union",
        children: [
          { id: "group:local:0", handle: "grouplocal0", producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] } },
        ],
      },
    };
    useNamedQueryStore.getState().upsert(folder);
    await runSceneRestore();
    expect(statusIsDone(useNamedQueryStore.getState().status["grouplocal"])).toBe(true);
    expect(useQueryRunStore.getState().isRunning("grouplocal")).toBe(false);
  });
});
