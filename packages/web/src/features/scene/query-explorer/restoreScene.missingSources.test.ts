import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

const toastWarning = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    warning: toastWarning,
    error: vi.fn(),
    success: vi.fn(),
    loading: vi.fn(),
  }),
}));

import { runSceneRestore } from "./restoreScene";

import { useGraphStore } from "@/entities/brain/store";
import { attachSourceCommand } from "@/entities/query/command/attachSourceCommand";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { importedConnector } from "@/entities/query/lib/importedConnector";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { hydrateWorkspace, serializeWorkspace, type WorkspaceDocV1 } from "@/entities/workspace/workspaceDoc";
import { GRAPHIFY_SAMPLE, MAP_OF_MATH_SAMPLE, sampleGraphUrl } from "@/features/datasets/model/sampleGraphs";
import { client } from "@/shared/api/apiClient";
import { queryClient } from "@/shared/api/queryClient";

const SAMPLE_TEXT = readFileSync(
  new URL("../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url),
  "utf8",
);

const MAP_OF_MATH_TEXT = readFileSync(
  new URL("../../../../public/samples/map-of-math.json", import.meta.url),
  "utf8",
);

/** What a hydrated workspace holds for an imported file: a binding plus its durable load query. */
const hydrateImportedSource = async (sourceId: string, sourceName: string): Promise<NamedQuery> => {
  await runQueryCommand(attachSourceCommand({ sourceId, sourceName, connectorId: importedConnector.id }));
  const load: NamedQuery = {
    id: `remote:${sourceId}:load`,
    handle: `load${sourceName.replace(/[^a-z]/gi, "")}`,
    label: `Load ${sourceName}`,
    origin: "user",
    enabled: true,
    producer: {
      kind: "remote",
      plan: { kind: "remote", connectorId: importedConnector.id, sourceId, sourceName, operation: { kind: "load" } },
    },
  };
  useNamedQueryStore.getState().upsert(load);
  return load;
};

/** A fetch stub that serves the bundled sample's own text for its own URL, and 404s anything else. */
const fetchServingSample = () =>
  vi.fn(async (url: string | URL | Request) =>
    String(url) === sampleGraphUrl(GRAPHIFY_SAMPLE)
      ? new Response(SAMPLE_TEXT)
      : new Response("", { status: 404 }),
  );

beforeEach(() => {
  toastWarning.mockReset();
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
});

describe("runSceneRestore with imported files", () => {
  it("keeps queries bound to an imported file that is no longer loaded, with a clear message", async () => {
    // A reload empties the in-memory dataset store, but the saved scene still names it.
    const load = await hydrateImportedSource("imported-gone-abc123", "gone-graph");

    await expect(runSceneRestore()).resolves.toBeUndefined();

    // #111 controller ruling: a restore never deletes saved queries it couldn't
    // restore. They stay saved (and the source stays attached) for a later restore,
    // e.g. once the user re-imports the file.
    const queries = useNamedQueryStore.getState().queries;
    expect(queries.some((q) => q.id === load.id)).toBe(true);
    expect(queries.some((q) => q.id === "attach:imported-gone-abc123")).toBe(true);
    expect(useSceneDataSourceStore.getState().attachedSources.has("imported-gone-abc123")).toBe(true);
    expect(toastWarning).toHaveBeenCalledTimes(1);
    expect(String(toastWarning.mock.calls[0]?.[0])).toBe(
      '"gone-graph" was an imported file and isn\'t loaded anymore. Import the file again to explore it.',
    );
  });

  it("keeps and restores an imported file that is still loaded", async () => {
    const source = importedConnector.fileImport.importFile({
      name: "obsidian-library-linker.graph.json",
      text: SAMPLE_TEXT,
    });
    const load = await hydrateImportedSource(source.sourceId, source.sourceName);

    await runSceneRestore();

    expect(toastWarning).not.toHaveBeenCalled();
    expect(useNamedQueryStore.getState().queries.some((q) => q.id === load.id)).toBe(true);
    expect(useGraphStore.getState().brain.graph.order).toBe(393);
  });

  it("recovers a source imported from the bundled sample URL by re-fetching it, so the toast never fires and every query restores", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(fetchServingSample());
    try {
      const source = importedConnector.fileImport.importFile({
        name: GRAPHIFY_SAMPLE.fileName,
        text: SAMPLE_TEXT,
      });
      const load = await hydrateImportedSource(source.sourceId, source.sourceName);
      const saved = JSON.parse(JSON.stringify(serializeWorkspace())) as unknown;

      // A reload: the in-memory file is gone, the saved scene still names it — but
      // this source's name and content match a sample the app ships itself.
      useImportedDatasetStore.getState().clear();
      await hydrateWorkspace(saved);
      await runSceneRestore({ force: true });

      expect(fetchSpy).toHaveBeenCalledWith(sampleGraphUrl(GRAPHIFY_SAMPLE));
      expect(toastWarning).not.toHaveBeenCalled();
      expect(useNamedQueryStore.getState().queries.some((q) => q.id === load.id)).toBe(true);
      expect(useSceneDataSourceStore.getState().attachedSources.has(source.sourceId)).toBe(true);
      expect(useGraphStore.getState().brain.graph.order).toBe(393);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("recovers the bundled sample saved under its own name (#179), back on the same source id", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(fetchServingSample());
    try {
      const source = importedConnector.fileImport.importFile({
        name: GRAPHIFY_SAMPLE.fileName,
        text: SAMPLE_TEXT,
        datasetName: GRAPHIFY_SAMPLE.name,
      });
      expect(source.sourceName).toBe("Graphify sample · obsidian-library-linker");
      const load = await hydrateImportedSource(source.sourceId, source.sourceName);
      const saved = JSON.parse(JSON.stringify(serializeWorkspace())) as unknown;

      useImportedDatasetStore.getState().clear();
      await hydrateWorkspace(saved);
      await runSceneRestore({ force: true });

      expect(fetchSpy).toHaveBeenCalledWith(sampleGraphUrl(GRAPHIFY_SAMPLE));
      expect(toastWarning).not.toHaveBeenCalled();
      expect(useNamedQueryStore.getState().queries.some((q) => q.id === load.id)).toBe(true);
      expect(useImportedDatasetStore.getState().datasets.get(source.sourceId)?.name).toBe(GRAPHIFY_SAMPLE.name);
      expect(useGraphStore.getState().brain.graph.order).toBe(393);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("recovers the bundled Map of math sample after a reload, back on the same source id (#273)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
      vi.fn(async (url: string | URL | Request) =>
        String(url) === sampleGraphUrl(MAP_OF_MATH_SAMPLE)
          ? new Response(MAP_OF_MATH_TEXT)
          : new Response("", { status: 404 }),
      ),
    );
    try {
      const source = importedConnector.fileImport.importFile({
        name: MAP_OF_MATH_SAMPLE.fileName,
        text: MAP_OF_MATH_TEXT,
        datasetName: MAP_OF_MATH_SAMPLE.name,
      });
      expect(source.sourceName).toBe(MAP_OF_MATH_SAMPLE.name);
      const load = await hydrateImportedSource(source.sourceId, source.sourceName);
      const saved = JSON.parse(JSON.stringify(serializeWorkspace())) as unknown;

      useImportedDatasetStore.getState().clear();
      await hydrateWorkspace(saved);
      await runSceneRestore({ force: true });

      expect(fetchSpy).toHaveBeenCalledWith(sampleGraphUrl(MAP_OF_MATH_SAMPLE));
      expect(toastWarning).not.toHaveBeenCalled();
      expect(useNamedQueryStore.getState().queries.some((q) => q.id === load.id)).toBe(true);
      const restored = useImportedDatasetStore.getState().datasets.get(source.sourceId);
      expect(restored?.name).toBe(MAP_OF_MATH_SAMPLE.name);
      expect(restored?.readWith?.id).toBe("lean");
      // 81 areas + 365 Wikidata-grouped famous items (196 Theorems, 169 Concepts);
      // #278 collapsed the original 441 per-statement nodes (522 total) into one node per Wikidata id.
      expect(useGraphStore.getState().brain.graph.order).toBe(446);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("falls through to the toast when re-fetching a bundled sample fails (offline), and leaves nothing partially registered", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network down"));
    try {
      const source = importedConnector.fileImport.importFile({
        name: GRAPHIFY_SAMPLE.fileName,
        text: SAMPLE_TEXT,
      });
      const load = await hydrateImportedSource(source.sourceId, source.sourceName);
      const saved = JSON.parse(JSON.stringify(serializeWorkspace())) as unknown;

      // A reload: the in-memory file is gone, the saved scene still names it, and this
      // time the self-heal re-fetch itself fails (offline, or the asset is gone).
      useImportedDatasetStore.getState().clear();
      await hydrateWorkspace(saved);
      await expect(runSceneRestore({ force: true })).resolves.toBeUndefined();

      expect(fetchSpy).toHaveBeenCalledWith(sampleGraphUrl(GRAPHIFY_SAMPLE));
      // Falls through to "still missing": the toast fires, same as any other imported
      // file that isn't loaded anymore, and nothing is deleted.
      expect(toastWarning).toHaveBeenCalledTimes(1);
      expect(String(toastWarning.mock.calls[0]?.[0])).toContain('"obsidian-library-linker"');
      expect(useNamedQueryStore.getState().queries.some((q) => q.id === load.id)).toBe(true);
      expect(useSceneDataSourceStore.getState().attachedSources.has(source.sourceId)).toBe(true);
      // No half-imported dataset left registered under some other id from the failed attempt.
      expect(useImportedDatasetStore.getState().datasets.size).toBe(0);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("reviewer repro: an imported file attached with NO remote queries, saved and reloaded", async () => {
    const getSpy = vi.spyOn(client, "GET");
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const consoleError = vi.spyOn(console, "error");
    try {
      // Never actually imported in this session (no matching bundled sample, no
      // dataset registered), so it stays unavailable after restore either way.
      const sourceId = "imported-mynotes-xyz789";
      const sourceName = "my-notes";
      await runQueryCommand(attachSourceCommand({ sourceId, sourceName, connectorId: importedConnector.id }));
      const saved = JSON.parse(JSON.stringify(serializeWorkspace())) as WorkspaceDocV1;
      // The binding is saved as what it is, under its own connector.
      expect(saved.sources.find((source) => source.sourceId === sourceId)?.connectorId).toBe(importedConnector.id);

      await hydrateWorkspace(saved);
      await runSceneRestore({ force: true });

      // Still unavailable (never imported this session), but nothing about it was
      // deleted: the binding and its attach marker both survive for a later restore.
      expect(useSceneDataSourceStore.getState().attachedSources.has(sourceId)).toBe(true);
      expect(useNamedQueryStore.getState().queries.some((q) => q.id === `attach:${sourceId}`)).toBe(true);
      expect(toastWarning).toHaveBeenCalledTimes(1);
      expect(String(toastWarning.mock.calls[0]?.[0])).toContain('"my-notes" was an imported file');
      expect(getSpy).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      getSpy.mockRestore();
      fetchSpy.mockRestore();
      consoleError.mockRestore();
    }
  });

  it("names every missing file when several are gone", async () => {
    await hydrateImportedSource("imported-one-aaa111", "one");
    await hydrateImportedSource("imported-two-bbb222", "two");

    await runSceneRestore();

    expect(String(toastWarning.mock.calls[0]?.[0])).toBe(
      '2 imported files aren\'t loaded anymore ("one", "two"). Import them again to explore them.',
    );
  });

  it("keeps the same saved query count across three consecutive reloads (#111)", async () => {
    // Three durable queries, one of them bound to a file that is never actually
    // re-imported across any of the three simulated reloads.
    await hydrateImportedSource("imported-gone-ccc333", "gone-graph");
    useNamedQueryStore.getState().upsert({
      id: "pipeline:a",
      handle: "pipelineA",
      origin: "user",
      producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] },
    });
    useNamedQueryStore.getState().upsert({
      id: "pipeline:b",
      handle: "pipelineB",
      origin: "user",
      producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] },
    });
    const countAfterSave = () => {
      const doc = JSON.parse(JSON.stringify(serializeWorkspace())) as WorkspaceDocV1;
      return doc.namedQueries.length;
    };
    const initialCount = countAfterSave();

    for (let reload = 0; reload < 3; reload += 1) {
      const saved = JSON.parse(JSON.stringify(serializeWorkspace())) as unknown;
      useImportedDatasetStore.getState().clear();
      await hydrateWorkspace(saved);
      await runSceneRestore({ force: true });
      expect(countAfterSave()).toBe(initialCount);
    }
  });
});

// #171 Q2, Q3: a Dataset under a connector this build does not register (here "retired")
// is dropped on hydrate, named once, and its Queries stay saved and never run.
describe("runSceneRestore with a connector this build does not have", () => {
  const savedWithRetiredConnector = (): WorkspaceDocV1 => ({
    version: 1,
    sources: [{ sourceId: "tg-1", connectorId: "retired" as never, displayName: "Atlas", ref: { sourceId: "tg-1" } }],
    namedQueries: [
      {
        id: "load-all:tg-1",
        handle: "loadall_tg1",
        label: "Load All: Atlas",
        origin: "system",
        producer: {
          kind: "remote",
          plan: { kind: "remote", connectorId: "retired" as never, sourceId: "tg-1", sourceName: "Atlas", operation: { kind: "load" } },
        },
      },
    ],
  });

  it("names the Dataset once, keeps its Query saved, and never runs it", async () => {
    await hydrateWorkspace(savedWithRetiredConnector());

    await runSceneRestore();
    await runSceneRestore();

    expect(toastWarning).toHaveBeenCalledTimes(1);
    expect(String(toastWarning.mock.calls[0]?.[0])).toBe(
      '1 Dataset ("Atlas") used a connector this version does not have.',
    );
    expect(useSceneDataSourceStore.getState().attachedSources.has("tg-1")).toBe(false);
    const saved = useNamedQueryStore.getState();
    expect(saved.queries.map((query) => query.id)).toEqual(["load-all:tg-1"]);
    expect(saved.status["loadall_tg1"]?.error).toBeUndefined();
    expect(serializeWorkspace().namedQueries.map((query) => query.id)).toEqual(["load-all:tg-1"]);
  });
});

// Wikidata's `load` re-read a graph the old server kept; with that gone it offers no `load`, so an
// older saved Workspace's Wikidata `load-all:` stays saved and is not run (nor marked failed).
describe("runSceneRestore with a Wikidata load-all from an older build", () => {
  it("keeps it saved and does not run it", async () => {
    await hydrateWorkspace({
      version: 1,
      sources: [{ sourceId: "demo-wikidata", connectorId: "wikidata", displayName: "Wikidata", ref: { sourceId: "demo-wikidata" } }],
      namedQueries: [
        {
          id: "load-all:demo-wikidata",
          handle: "loadall_demowikidata",
          label: "Load All: Wikidata",
          origin: "system",
          producer: {
            kind: "remote",
            plan: { kind: "remote", connectorId: "wikidata", sourceId: "demo-wikidata", sourceName: "Wikidata", operation: { kind: "load" } },
          },
        },
      ],
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      await runSceneRestore();

      expect(fetchSpy).not.toHaveBeenCalled();
      const store = useNamedQueryStore.getState();
      expect(store.queries.map((query) => query.id)).toEqual(["load-all:demo-wikidata"]);
      expect(store.status["loadall_demowikidata"]?.error).toBeUndefined();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
