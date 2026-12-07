// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The embed Worker, as a stand-in: every search points along the first axis.
vi.mock("@/entities/query/lib/importedConnector/loadEmbedRunner", () => ({
  loadEmbedRunner: async () => ({ run: async (task: string) => (task === "embed" ? Float32Array.from([1, 0, 0]) : true) }),
}));

import { useSemanticQueryRuntime } from "./useSemanticQueryRuntime";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { clearMeaningPending, markMeaningPending } from "@/entities/query/lib/importedConnector/meaningPending";
import { connectorRegistry } from "@/entities/query/model/connector";
import { semanticQueryDescriptor } from "@/entities/query/model/semanticQuery";
import { deriveSinkResultDisplay, useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";

/**
 * The owner's bug (2026-10-27): a semantic sink typed before the vault had vectors never scored the
 * vault once they arrived, and nothing said the vault was being read. The fan-out reads each source's
 * connector for whether it stores meaning, so it has to hear when that changes.
 */

const MODEL = "Xenova/paraphrase-multilingual-MiniLM-L12-v2";
const ID = "imported-vault-meaning";
const int8 = (values: number[]): string => {
  const bytes = Int8Array.from(values.map((v) => Math.round(v * 127)));
  return btoa(String.fromCharCode(...new Uint8Array(bytes.buffer)));
};
const NOTES = ["a.md", "b.md", "c.md", "d.md", "e.md", "f.md", "g.md", "h.md", "i.md", "j.md"];
/** The vault's embedding of these notes: a.md points along the search, the rest spread over the other axes. */
const embeddingOf = (notes: readonly string[]) => ({
  model: MODEL,
  dtype: "q8",
  dims: 3,
  encoding: "int8-base64",
  vectors: Object.fromEntries(
    notes.map((name) => {
      const i = NOTES.indexOf(name);
      return [name, int8(i === 0 ? [1, 0, 0] : [0.1 * i, Math.cos(i), Math.sin(i)])];
    }),
  ),
});
/** The vault as a Dataset, with the vectors of `embedded` (none: as it is first imported). */
const dataset = (embedded: readonly string[] = []) =>
  ({
    id: ID,
    readWith: { id: "obsidian" },
    files: [{ name: "v.vault.json", json: { vault: { format: "vault" }, nodes: [], links: [], ...(embedded.length > 0 ? { embedding: embeddingOf(embedded) } : {}) } }],
  }) as never;

const sceneId = (name: string) => `${ID}:${name}`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const SINK = semanticQueryDescriptor("semantic:sink:S", {
  queryText: "user interface",
  threshold01: 0.35,
  limit: 500,
  scope: "attached-scene",
  mode: "sink",
  sinkId: "S",
});
const entry = () => useSemanticQueryResultStore.getState().entries[SINK.id];
const addNotes = () => {
  for (const name of NOTES) useGraphStore.getState().brain.mutate.addNode(sceneId(name), { label: name, properties: {} } as never);
};
/** What a Dataset re-read does to the Scene: every node of the load goes, and comes back. */
const churnNotes = () => {
  for (const name of NOTES) useGraphStore.getState().brain.mutate.dropNode(sceneId(name));
  addNotes();
};

const mountSink = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const descriptors = [SINK];
  // The Meaning-pull runtime: node churn is counted, not scored, until the person asks.
  return { client, ...renderHook(() => useSemanticQueryRuntime({ descriptors, enabled: true, sceneRefreshMode: "manual" }), { wrapper }) };
};

describe("a sink and a vault whose vectors arrive later", () => {
  beforeEach(() => {
    useSceneDataSourceStore.getState().clearAll();
    useGraphStore.getState().resetScene();
    useImportedDatasetStore.getState().clear();
    useSemanticQueryResultStore.getState().clear();
    clearMeaningPending(ID);
  });
  afterEach(cleanup);

  it("scores the vault once its vectors arrive, with no Re-score click", async () => {
    useImportedDatasetStore.getState().add(dataset());
    useSceneDataSourceStore.getState().attachSource(ID, "Vault", "imported");
    addNotes();
    mountSink();
    await act(async () => {
      await sleep(800);
    });
    expect(entry()?.rows).toHaveLength(0);

    // The embed pass ends: the Dataset is read again with its vectors, and the Scene's nodes churn.
    await act(async () => {
      useImportedDatasetStore.getState().add(dataset(NOTES));
      churnNotes();
    });
    await vi.waitFor(() => expect(entry()?.rows.length).toBeGreaterThan(0), { timeout: 6000 });
    expect(entry()?.rows.find((row) => row.nodeId === sceneId("a.md"))?.passesThreshold).toBe(true);
  }, 15000);

  it("scores again when a partial embedding is followed by the full one", async () => {
    useImportedDatasetStore.getState().add(dataset(["b.md", "c.md", "d.md"]));
    useSceneDataSourceStore.getState().attachSource(ID, "Vault", "imported");
    addNotes();
    mountSink();
    await vi.waitFor(() => expect(entry()?.rows.length).toBeGreaterThan(0), { timeout: 6000 });
    expect(entry()?.rows.some((row) => row.nodeId === sceneId("a.md"))).toBe(false);
    // From here on the sink's rows are never empty: a re-score keeps the rows it had until the new ones come.
    const blanks: number[] = [];
    const stopWatching = useSemanticQueryResultStore.subscribe((state) => {
      if ((state.entries[SINK.id]?.rows.length ?? 0) === 0) blanks.push(Date.now());
    });

    // The same notes are in the Scene: only the vectors are new.
    await act(async () => {
      useImportedDatasetStore.getState().add(dataset(NOTES));
    });
    await vi.waitFor(() => expect(entry()?.rows.some((row) => row.nodeId === sceneId("a.md") && row.passesThreshold)).toBe(true), { timeout: 6000 });
    stopWatching();
    expect(blanks).toEqual([]);
  }, 15000);

  it("keeps its scores, and does not search again, when the vault is read again with the same vectors", async () => {
    useImportedDatasetStore.getState().add(dataset(NOTES));
    useSceneDataSourceStore.getState().attachSource(ID, "Vault", "imported");
    addNotes();
    const { client } = mountSink();
    await vi.waitFor(() => expect(entry()?.rows.length).toBeGreaterThan(0), { timeout: 6000 });
    const keys = () => JSON.stringify(client.getQueryCache().getAll().map((query) => query.queryKey));
    const before = keys();
    const updatedAt = entry()?.updatedAt;

    // An Obsidian edit: the bundle is rebuilt, the Dataset is read again, the embedding is a new object with the same vectors.
    await act(async () => {
      useImportedDatasetStore.getState().add(dataset(NOTES));
      // And writes to the store that are about no vector at all.
      useImportedDatasetStore.getState().add({ ...(dataset() as object), id: "imported-other" } as never);
    });
    await act(async () => {
      await sleep(1000);
    });
    expect(keys()).toBe(before);
    expect(entry()?.updatedAt).toBe(updatedAt);
  }, 15000);
});

describe("a sink that waits for the vault's meaning", () => {
  beforeEach(() => {
    useSceneDataSourceStore.getState().clearAll();
    useGraphStore.getState().resetScene();
    useImportedDatasetStore.getState().clear();
    useSemanticQueryResultStore.getState().clear();
    clearMeaningPending(ID);
  });
  afterEach(cleanup);

  it("says it waits while the vault's notes are being read, and scores on its own when they are", async () => {
    useImportedDatasetStore.getState().add(dataset());
    markMeaningPending(ID);
    useSceneDataSourceStore.getState().attachSource(ID, "Vault", "imported");
    addNotes();
    mountSink();
    await vi.waitFor(() => expect(entry()?.statuses).toEqual([expect.objectContaining({ sourceId: ID, status: "waiting" })]), { timeout: 6000 });

    await act(async () => {
      useImportedDatasetStore.getState().add(dataset(NOTES));
      clearMeaningPending(ID);
    });
    await vi.waitFor(() => expect(entry()?.rows.length).toBeGreaterThan(0), { timeout: 6000 });
    expect(entry()?.statuses.some((status) => status.status === "waiting")).toBe(false);
  }, 15000);

  it("does not say it waits for a Dataset that no pass is reading", async () => {
    useImportedDatasetStore.getState().add(dataset());
    useSceneDataSourceStore.getState().attachSource(ID, "Vault", "imported");
    addNotes();
    mountSink();
    await act(async () => {
      await sleep(900);
    });
    expect(entry()?.statuses).toEqual([]);
  }, 15000);

  it("says it waits even with another source that scores attached (Wikidata always is), and that source's rows outrank it", async () => {
    const wikidata = connectorRegistry.get("wikidata")! as unknown as { semanticSearch: () => Promise<{ matches: never[] }> };
    const search = vi.spyOn(wikidata, "semanticSearch").mockResolvedValue({ matches: [] });
    try {
      useImportedDatasetStore.getState().add(dataset());
      markMeaningPending(ID);
      useSceneDataSourceStore.getState().attachSource("wikidata-scratch", "Wikidata", "wikidata");
      useSceneDataSourceStore.getState().attachSource(ID, "Vault", "imported");
      addNotes();
      mountSink();
      await vi.waitFor(
        () =>
          expect(entry()?.statuses.map((status) => `${status.sourceId}:${status.status}`).sort()).toEqual([`${ID}:waiting`, "wikidata-scratch:ready"]),
        { timeout: 6000 },
      );
      expect(search).toHaveBeenCalled();
      // Nothing scored: the chip says it waits, not a bare 0n.
      expect(deriveSinkResultDisplay(entry(), null)).toEqual({ kind: "waiting" });
    } finally {
      search.mockRestore();
    }
  }, 15000);
});
