// @vitest-environment jsdom
import { EMBED_MODEL, encodeInt8, FULL_SCORE_DEVIATIONS, noteDigest, readVault, toCorpusEmbedding } from "@semantra/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { useSemanticQueryRuntime } from "./useSemanticQueryRuntime";

import { useGraphStore } from "@/entities/brain/store";
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { loadEmbedRunner } from "@/entities/query/lib/importedConnector/loadEmbedRunner";
import { datasetAnchorSinkDescriptorId } from "@/entities/query/model/semanticQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { importVaultBundle } from "@/features/obsidian-connector/obsidianDataset";
import { useSemanticQueryDescriptors } from "@/features/scene/hooks/useSemanticQueryDescriptors";

vi.mock("@/entities/query/lib/importedConnector/loadEmbedRunner", () => ({
  loadEmbedRunner: vi.fn(async () => ({ run: async () => true })),
}));

const anchorPath = "notes/中心.md";
const relatedPath = "related.md";
const oppositePath = "opposite.md";
const outsidePath = "outside.md";
const missingPath = "missing.md";

const importVault = async (name: string) => {
  const files = [anchorPath, relatedPath, oppositePath, outsidePath, missingPath].map((path) => ({
    path,
    text: `# ${path}\nA note in ${name}.`,
    modified: 0,
    size: 40,
  }));
  const bundle = readVault(name, files);
  const notes = files.map(({ path, text }) => ({ path, digest: noteDigest(path, text) }));
  const vectors = [[0, 1], [Math.SQRT1_2, Math.SQRT1_2], [0, -1], [0, 1]];
  bundle.embedding = toCorpusEmbedding({
    recipe: { ...EMBED_MODEL, dims: 2 },
    entries: Object.fromEntries(vectors.map((vector, index) => [
      notes[index].digest,
      { vector: encodeInt8(Float32Array.from(vector)) },
    ])),
  }, notes)!;
  return importVaultBundle(bundle, undefined, { reveal: false });
};

const mountAnchor = (anchorNodeId: string) => {
  const id = datasetAnchorSinkDescriptorId(anchorNodeId);
  useNamedQueryStore.getState().upsert({
    id,
    handle: "vault_anchor",
    producer: { kind: "sink", text: "Vault anchor", threshold01: 0.5, limit: 50, scope: "attached-scene" },
  });
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  renderHook(() => useSemanticQueryRuntime({ descriptors: useSemanticQueryDescriptors() }), { wrapper });
  return () => useSemanticQueryResultStore.getState().entries[id];
};

afterEach(() => {
  cleanup();
  useNamedQueryStore.getState().clear();
  useSemanticQueryResultStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  vi.clearAllMocks();
});

it("scores in-scene notes from the vault bundle's stored anchor vector without loading the embed Worker", async () => {
  const sourceId = await importVault("Test Vault");
  await importVault("Other Vault");
  const graph = useGraphStore.getState().brain;
  graph.mutate.dropNode(`${sourceId}:${outsidePath}`);
  vi.mocked(loadEmbedRunner).mockClear(); // Import can prewarm the model. Scoring must never touch it.

  const entry = mountAnchor(`${sourceId}:${anchorPath}`);
  await waitFor(() => expect(entry()?.rows).toHaveLength(3));
  expect(entry().statuses.map((status) => status.sourceId)).toEqual([sourceId]);
  expect(entry().rows.map((row) => row.nodeId)).toEqual(
    [anchorPath, relatedPath, oppositePath].map((path) => `${sourceId}:${path}`),
  );
  // Deviations above the Dataset's mean cosine (core's scoreVectors), the scale a typed vault sink
  // uses: the mean and spread run over every stored vector, the note dropped from the Scene included.
  const cosines = [1, Math.SQRT1_2, -1, 1];
  const mean = cosines.reduce((sum, value) => sum + value, 0) / cosines.length;
  const spread = Math.sqrt(cosines.reduce((sum, value) => sum + value * value, 0) / cosines.length - mean * mean);
  const expected = (cosine: number) => Math.min(1, Math.max(0, (cosine - mean) / spread / FULL_SCORE_DEVIATIONS));
  expect(entry().rows[0].score).toBeCloseTo(expected(1));
  expect(entry().rows[1].score).toBeCloseTo(expected(Math.SQRT1_2));
  expect(entry().rows[2].score).toBe(0);
  expect(entry().rows[0].score).toBeLessThan(1); // Not the raw cosine.
  expect(loadEmbedRunner).not.toHaveBeenCalled();
});

it("settles with no scores when the anchor note has no vector", async () => {
  const sourceId = await importVault("Test Vault");
  vi.mocked(loadEmbedRunner).mockClear();

  const entry = mountAnchor(`${sourceId}:${missingPath}`);
  await waitFor(() => expect(entry()?.statuses).toMatchObject([{ sourceId, status: "ready" }]));
  expect(entry().rows).toEqual([]);
  expect(loadEmbedRunner).not.toHaveBeenCalled();
});
