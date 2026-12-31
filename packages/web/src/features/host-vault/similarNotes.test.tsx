// @vitest-environment jsdom
// "Similar notes" from the vault snapshot to the named matches: the real sync, import, menu list, sink and scoring,
// with only the model faked (`recall`). The vectors are in the file form core's `toCorpusEmbedding` makes.
import { EMBED_MODEL, encodeInt8, noteDigest, toCorpusEmbedding, type VaultIndexSnapshot } from "@semantra/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/entities/query/lib/importedConnector/loadEmbedRunner", () => ({
  loadEmbedRunner: vi.fn(async () => ({ run: async () => true })),
}));
vi.mock("./hostVaultMeaning", () => ({ recall: vi.fn(), embedRest: vi.fn() }));

import { recall } from "./hostVaultMeaning";
import { forgetHostVault, hostVaultDatasetId, startHostVaultSync } from "./hostVaultSync";
import { SIMILAR_NOTES_SHOWN, similarNotesFor, startSimilarNotes } from "./similarNotes";

import { useGraphStore } from "@/entities/brain/store";
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { importedSceneId, type ImportedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import { importedNodeActions } from "@/entities/query/lib/importedConnector/nodeActions";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { withSimilarRows } from "@/features/command-palette/similarRows";
import { useSemanticQueryDescriptors } from "@/features/scene/hooks/useSemanticQueryDescriptors";
import { removeStructuralQuery } from "@/features/scene/query-explorer/structuralQueryControls";
import { useSemanticQueryRuntime } from "@/features/scene/query-explorer/useSemanticQueryRuntime";
import { browserHost } from "@/shared/host/browserHost";
import { createHostValue, type HostPort } from "@/shared/host/hostPort";

/** Notes on a half circle: the lower the number, the nearer in meaning to `Fruit 0`. */
const NOTES = Array.from({ length: 16 }, (_, index) => ({ path: `notes/Fruit ${index}.md`, degrees: index * 10 }));

const snapshot: VaultIndexSnapshot = {
  name: "V",
  notes: NOTES.map(({ path }) => ({ path, text: "A note.", modified: 1, size: 10, refs: [], tags: [] })),
};

const recalled = () => {
  const notes = NOTES.map(({ path }) => ({ path, text: "A note.", digest: noteDigest(path, "A note."), key: path }));
  const entries = Object.fromEntries(
    NOTES.map(({ degrees }, index) => {
      const angle = (degrees * Math.PI) / 180;
      return [notes[index]!.digest, { vector: encodeInt8(Float32Array.from([Math.cos(angle), Math.sin(angle)])) }];
    }),
  );
  return { notes, vectors: new Map(), missing: [], embedding: toCorpusEmbedding({ recipe: { ...EMBED_MODEL, dims: 2 }, entries }, notes)! };
};

const sceneId = (index: number) => importedSceneId(hostVaultDatasetId() as ImportedDatasetId, `notes/Fruit ${index}.md`);
const rows = (query: string) => withSimilarRows(query, []).map(({ label, disabled }) => (disabled ? `(${label})` : label));

describe("Similar notes", () => {
  const vault = createHostValue<VaultIndexSnapshot | null>(null);
  const allowSimilar = vi.fn();
  const host: HostPort = { ...browserHost, kind: "obsidian", vault, readAsset: vi.fn(), allowSimilar };
  let stops: (() => void)[];

  beforeEach(async () => {
    vi.mocked(recall).mockResolvedValue(recalled());
    stops = [startHostVaultSync(host), startSimilarNotes(host)];
    vault.set(snapshot);
    await vi.waitFor(() => expect(hostVaultDatasetId()).not.toBeNull());
  });
  afterEach(() => {
    cleanup();
    stops.forEach((stop) => stop());
    forgetHostVault();
    vault.set(null);
    useNamedQueryStore.getState().clear();
    useSemanticQueryResultStore.getState().clear();
    useSceneDataSourceStore.setState({ attachedSources: new Map() });
    useImportedDatasetStore.setState({ datasets: new Map() });
    useGraphStore.getState().resetScene();
    vi.clearAllMocks();
  });

  const action = () => importedNodeActions().find(({ id }) => id === "vault:similar-notes")!;
  const ask = (index: number) =>
    action().run({ nodeId: sceneId(index), sourceId: hostVaultDatasetId()!, event: undefined as never });
  const searches = () => useNamedQueryStore.getState().queries.filter(({ id }) => id.startsWith("imported:anchor-sink:"));

  it("from a note's menu searches by one note at a time, and lets the host ask about Similar again", () => {
    ask(3);
    expect(allowSimilar).toHaveBeenCalledOnce();
    ask(0);
    expect(searches().map(({ label }) => label)).toEqual(["Similar to Fruit 0"]);
  });

  it("scores from the vault's stored vectors, the note first and then its nearest", async () => {
    const { showWholeVault } = await import("./hostCommands");
    showWholeVault();
    await vi.waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBeGreaterThanOrEqual(NOTES.length));
    ask(0);
    const id = searches()[0]!.id;
    const client = new QueryClient();
    renderHook(() => useSemanticQueryRuntime({ descriptors: useSemanticQueryDescriptors() }), {
      wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    await vi.waitFor(() => expect(useSemanticQueryResultStore.getState().entries[id]?.rows?.length).toBeGreaterThan(0), { timeout: 10_000 });
    expect(useSemanticQueryResultStore.getState().entries[id]!.rows!.map((row) => row.nodeId)).toEqual(
      Array.from({ length: SIMILAR_NOTES_SHOWN + 1 }, (_, index) => sceneId(index)),
    );
  });

  it("returns eight names in order of score, without the note itself, and goes inactive when the magnet goes", async () => {
    const { showWholeVault } = await import("./hostCommands");
    showWholeVault();
    await vi.waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBeGreaterThanOrEqual(NOTES.length));

    expect(
      similarNotesFor(sceneId(0), useNamedQueryStore.getState().queries, useSemanticQueryResultStore.getState().entries),
    ).toEqual({ status: "inactive" });

    ask(0);
    // Before scoring completes, the section reports that notes are still being read.
    expect(
      similarNotesFor(sceneId(0), useNamedQueryStore.getState().queries, useSemanticQueryResultStore.getState().entries),
    ).toEqual({ status: "reading", notes: [] });

    const client = new QueryClient();
    renderHook(() => useSemanticQueryRuntime({ descriptors: useSemanticQueryDescriptors() }), {
      wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });

    await vi.waitFor(
      () =>
        expect(
          similarNotesFor(sceneId(0), useNamedQueryStore.getState().queries, useSemanticQueryResultStore.getState().entries).status,
        ).toBe("ready"),
      { timeout: 10_000 },
    );

    const ready = similarNotesFor(
      sceneId(0),
      useNamedQueryStore.getState().queries,
      useSemanticQueryResultStore.getState().entries,
    );
    expect(ready.status).toBe("ready");
    if (ready.status !== "ready") return;
    expect(ready.notes).toHaveLength(SIMILAR_NOTES_SHOWN);
    expect(ready.notes.map((note) => note.label)).toEqual(
      Array.from({ length: SIMILAR_NOTES_SHOWN }, (_, index) => `Fruit ${index + 1}`),
    );
    expect(ready.notes.some((note) => note.nodeId === sceneId(0))).toBe(false);
    for (let i = 1; i < ready.notes.length; i += 1) {
      expect(ready.notes[i - 1]!.score).toBeGreaterThanOrEqual(ready.notes[i]!.score);
    }

    // Another note has no Similar notes magnet of its own.
    expect(
      similarNotesFor(sceneId(1), useNamedQueryStore.getState().queries, useSemanticQueryResultStore.getState().entries),
    ).toEqual({ status: "inactive" });

    // Removing the magnet takes the list away.
    removeStructuralQuery(searches()[0]!.id);
    expect(
      similarNotesFor(sceneId(0), useNamedQueryStore.getState().queries, useSemanticQueryResultStore.getState().entries),
    ).toEqual({ status: "inactive" });
  });

  it("offers the palette the note it names, and nothing for other words", () => {
    expect(rows("similar to Fruit 12")).toEqual(["Similar notes to Fruit 12"]);
    expect(rows("Similar notes to fruit 1")[0]).toBe("Similar notes to Fruit 1");
    expect(rows("similar to Tomatoes")).toEqual(["(No note called “Tomatoes”)"]);
    expect(rows("similar")).toEqual(["(Similar notes: type “similar to” and a note's name)"]);
    expect(rows("similarity")).toEqual([]);
    expect(rows("Fruit 1")).toEqual([]);
  });
});
