import { readObsidianIndex, type VaultIndexSnapshot } from "@semantra/core";
import { afterEach, describe, expect, it, vi } from "vitest";

const cache = vi.hoisted(() => new Map<string, string>());
vi.mock("@/features/obsidian-connector/vaultDirectory", () => ({
  recallVectors: vi.fn(async (keys: string[]) => ({
    vectors: new Map(keys.filter((key) => cache.has(key)).map((key) => [key, cache.get(key)!])),
    stale: new Set(),
  })),
  rememberVectors: vi.fn(async (vectors: Record<string, string>) => {
    for (const [key, vector] of Object.entries(vectors)) cache.set(key, vector);
  }),
  pruneVectors: vi.fn(async () => undefined),
}));
vi.mock("@/features/obsidian-connector/vaultEmbedding", async (original) => ({
  ...(await original<typeof import("@/features/obsidian-connector/vaultEmbedding")>()),
  embedVault: vi.fn(),
  loadVaultModel: vi.fn(async () => undefined),
}));

import { embedRest, recall } from "./hostVaultMeaning";

import { termDocOf } from "@/entities/query/lib/importedConnector/termDocs";
import { rememberVectors } from "@/features/obsidian-connector/vaultDirectory";
import { embedVault, loadVaultModel } from "@/features/obsidian-connector/vaultEmbedding";

const snapshot: VaultIndexSnapshot = {
  name: "V",
  notes: [
    { path: "a.md", text: "# A\n\nApples.", modified: 1, size: 12, refs: [], tags: [] },
    { path: "b.md", text: "# B\n\nBananas.", modified: 1, size: 13, refs: [], tags: [] },
  ],
};

describe("hostVaultMeaning (ticket 022)", () => {
  afterEach(() => {
    cache.clear();
    vi.clearAllMocks();
  });

  it("recalls what the cache knows, by note path, with no model, and counts the rest", async () => {
    const bundle = readObsidianIndex(snapshot);
    const first = await recall(bundle, snapshot.notes);
    expect(first.missing).toHaveLength(2);
    expect(first.embedding).toBeNull();
    cache.set(first.notes.find((note) => note.path === "a.md")!.key, "fw==");
    const second = await recall(bundle, snapshot.notes);
    expect(second.missing).toEqual([first.notes.find((note) => note.path === "b.md")!.key]);
    expect(second.embedding).toMatchObject({ dims: 1, encoding: "int8-base64", vectors: { "a.md": "fw==" } });
    expect(second.embedding!.model).toBe("Xenova/paraphrase-multilingual-MiniLM-L12-v2");
  });

  it("remembers a term doc for each note, on the IndexedDB branch and the shared index branch, and shows the digests (059)", async () => {
    const bundle = readObsidianIndex(snapshot);
    const first = await recall(bundle, snapshot.notes);
    for (const note of first.notes) expect(termDocOf(note.digest)).toBeDefined();
    expect(termDocOf(first.notes[0]!.digest)!.length).toBeGreaterThan(0);
    cache.set(first.notes.find((note) => note.path === "a.md")!.key, "fw==");
    const second = await recall(bundle, snapshot.notes);
    expect(second.embedding!.digests).toEqual({ "a.md": first.notes.find((note) => note.path === "a.md")!.digest });
    // The shared index, here a file that is busy: the docs are remembered before it is read.
    const other = { path: "c.md", text: "# C\n\nCherries only here.", modified: 1, size: 20, refs: [], tags: [] };
    const store = { read: vi.fn(async () => ({ kind: "unavailable", why: "busy" })) };
    const shared = await recall(readObsidianIndex({ ...snapshot, notes: [other] }), [other], store as never);
    expect(termDocOf(shared.notes[0]!.digest)).toBeDefined();
  });

  it("hands the pass's progress on, by notes done of all notes", async () => {
    const bundle = readObsidianIndex(snapshot);
    const known = await recall(bundle, snapshot.notes);
    vi.mocked(embedVault).mockImplementation(async (_notes, options) => {
      options?.onProgress?.(1, 2);
      options?.onProgress?.(2, 2);
      return { model: "m", dtype: "q8", dims: 1, encoding: "int8-base64", vectors: { "a.md": "fw==" } };
    });
    const seen: [number, number][] = [];
    await embedRest(known, undefined, (done, total) => seen.push([done, total]));
    expect(seen).toEqual([
      [1, 2],
      [2, 2],
    ]);
  });

  it("embeds the rest and remembers only what it embedded", async () => {
    const bundle = readObsidianIndex(snapshot);
    const known = await recall(bundle, snapshot.notes);
    const a = known.notes.find((note) => note.path === "a.md")!;
    cache.set(a.key, "fw==");
    const withA = await recall(bundle, snapshot.notes);
    vi.mocked(embedVault).mockResolvedValue({ model: "m", dtype: "q8", dims: 1, encoding: "int8-base64", vectors: { "a.md": "fw==", "b.md": "AQ==" } });
    const result = await embedRest(withA);
    expect(result.embedding?.vectors).toEqual({ "a.md": "fw==", "b.md": "AQ==" });
    expect(result).toMatchObject({ made: 1, unembedded: [], loaded: true });
    const remembered = vi.mocked(rememberVectors).mock.calls[0]![0];
    expect(Object.values(remembered)).toEqual(["AQ=="]);
  });

  it("says a pass that made nothing made nothing, and which notes still have no vector", async () => {
    const bundle = readObsidianIndex(snapshot);
    const known = await recall(bundle, snapshot.notes);
    cache.set(known.notes[0]!.key, "fw==");
    const partly = await recall(bundle, snapshot.notes);
    // The model would not load: embedVault hands back the cached vector only.
    vi.mocked(embedVault).mockResolvedValue({ model: "m", dtype: "q8", dims: 1, encoding: "int8-base64", vectors: { [known.notes[0]!.path]: "fw==" } });
    await expect(embedRest(partly)).resolves.toMatchObject({ made: 0, unembedded: partly.missing, loaded: true });
    expect(rememberVectors).not.toHaveBeenCalled();
  });

  // F11: no vector at all after the model loaded is a load failure, not every note choking.
  it("takes a pass that ends with no vector at all for a load failure, not for notes the model chokes on", async () => {
    vi.mocked(embedVault).mockResolvedValue(null);
    const known = await recall(readObsidianIndex(snapshot), snapshot.notes);
    await expect(embedRest(known)).resolves.toEqual({ embedding: null, made: 0, unembedded: known.missing, loaded: false });
    expect(rememberVectors).not.toHaveBeenCalled();
  });

  it("takes a Worker that stopped before any vector was made for a load failure", async () => {
    const bundle = readObsidianIndex(snapshot);
    const known = await recall(bundle, snapshot.notes);
    cache.set(known.notes[0]!.key, "fw==");
    const partly = await recall(bundle, snapshot.notes);
    vi.mocked(embedVault).mockImplementation(async (_notes, options) => {
      options?.onWorkerStopped?.();
      return { model: "m", dtype: "q8", dims: 1, encoding: "int8-base64", vectors: { [known.notes[0]!.path]: "fw==" } };
    });
    await expect(embedRest(partly)).resolves.toMatchObject({ loaded: false, made: 0 });
  });

  it("blames no note for a Worker that stopped after it made some vectors: the rest are tried again", async () => {
    const known = await recall(readObsidianIndex(snapshot), snapshot.notes);
    vi.mocked(embedVault).mockImplementation(async (_notes, options) => {
      options?.onWorkerStopped?.();
      return { model: "m", dtype: "q8", dims: 1, encoding: "int8-base64", vectors: { "a.md": "AQ==" } };
    });
    await expect(embedRest(known)).resolves.toMatchObject({ loaded: true, made: 1, unembedded: [] });
  });

  it("says the model did not load, apart from notes it could not embed, and embeds nothing", async () => {
    vi.mocked(loadVaultModel).mockRejectedValueOnce(new Error("Failed to fetch"));
    const known = await recall(readObsidianIndex(snapshot), snapshot.notes);
    await expect(embedRest(known)).resolves.toMatchObject({ loaded: false, made: 0, unembedded: known.missing });
    expect(embedVault).not.toHaveBeenCalled();
  });
});
