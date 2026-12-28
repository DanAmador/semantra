import type { CorpusEmbedding, VaultIndexSnapshot } from "@semantra/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/obsidian-connector/obsidianDataset", () => ({
  importVaultBundle: vi.fn(async () => "imported-vault-1"),
  replaceVaultBundle: vi.fn(async () => undefined),
}));
vi.mock("@/entities/source/sceneDataSourceStore", () => ({
  useSceneDataSourceStore: { getState: () => ({ attachedSources: { has: () => true } }) },
}));
vi.mock("@/entities/query/lib/importedConnector/datasetStore", () => ({
  getImportedDataset: vi.fn((id: string) => (id === "imported-vault-1" ? { id } : undefined)),
}));
vi.mock("./hostVaultMeaning", () => ({ recall: vi.fn(), embedRest: vi.fn() }));

import { embedRest, recall } from "./hostVaultMeaning";
import { askVaultMeaning, forgetHostVault, startHostVaultSync } from "./hostVaultSync";

import { useGraphStore } from "@/entities/brain/store";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { importVaultBundle, replaceVaultBundle } from "@/features/obsidian-connector/obsidianDataset";
import { browserHost } from "@/shared/host/browserHost";
import { createHostValue, type HostPort } from "@/shared/host/hostPort";

const snapshot = (text = "# Note"): VaultIndexSnapshot => ({
  name: "V",
  notes: [{ path: "a.md", text, modified: 1, size: text.length, refs: [], tags: [] }],
});
const EMBEDDING: CorpusEmbedding = { model: "m", dtype: "q8", dims: 1, encoding: "int8-base64", vectors: { "a.md": "fw==" } };
const note = (key: string) => ({ path: `${key}.md`, text: key, digest: key, key });
/** What `recall` found: `missing` the keys with no vector; the notes are those keys plus `cached`. */
const recalled = (missing: string[], embedding: CorpusEmbedding | null = null, cached: string[] = []) => ({
  notes: [...cached, ...missing].map(note),
  vectors: new Map(cached.map((key) => [key, "fw=="])),
  missing,
  embedding,
});
/** A pass's answer: what it embedded (`made`) and the keys still without a vector. */
const pass = (embedding: CorpusEmbedding | null, made: number, unembedded: string[] = [], loaded = true) => ({ embedding, made, unembedded, loaded });
/** An embedding with a vector for each of these notes (by the `note` helper's path). */
const vectorsFor = (...keys: string[]): CorpusEmbedding => ({ ...EMBEDDING, vectors: Object.fromEntries(keys.map((key) => [`${key}.md`, "fw=="])) });
const READY = "Semantra: the vault's meaning is ready";

describe("the host vault's meaning (ticket 022)", () => {
  let vault: ReturnType<typeof createHostValue<VaultIndexSnapshot | null>>;
  const withFiles = (): HostPort => ({ ...browserHost, kind: "obsidian", vault, readAsset: vi.fn() });
  beforeEach(() => {
    // The vault embeds once asked (it opens with nothing drawn): these tests are about the pass itself.
    askVaultMeaning();
    vault = createHostValue<VaultIndexSnapshot | null>(null);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "debug").mockImplementation(() => {});
  });
  afterEach(() => {
    forgetHostVault();
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it("embeds nothing under a host without Similar's files", async () => {
    const stop = startHostVaultSync({ ...browserHost, kind: "obsidian", vault });
    vault.set(snapshot());
    await vi.waitFor(() => expect(importVaultBundle).toHaveBeenCalledOnce());
    expect(recall).not.toHaveBeenCalled();
    expect(vi.mocked(importVaultBundle).mock.calls[0]![0].embedding).toBeUndefined();
    stop();
  });

  it("holds the pass while nothing is drawn, and starts it when the first node is", async () => {
    forgetHostVault();
    vi.mocked(recall).mockResolvedValue(recalled(["k1"]));
    let finish!: (result: ReturnType<typeof pass>) => void;
    vi.mocked(embedRest).mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const stop = startHostVaultSync(withFiles());
    vault.set(snapshot());
    await vi.waitFor(() => expect(recall).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(embedRest).not.toHaveBeenCalled();
    useGraphStore.getState().brain.mutate.upsertNode("n1", { id: "n1", label: "N1", type: "note", active: true });
    await vi.waitFor(() => expect(embedRest).toHaveBeenCalledOnce());
    finish(pass(EMBEDDING, 1));
    await vi.waitFor(() => expect(replaceVaultBundle).toHaveBeenCalledOnce());
    stop();
    useGraphStore.getState().resetScene();
  });

  it("starts the held pass when a meaning query is turned on", async () => {
    forgetHostVault();
    vi.mocked(recall).mockResolvedValue(recalled(["k1"]));
    let finish!: (result: ReturnType<typeof pass>) => void;
    vi.mocked(embedRest).mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const stop = startHostVaultSync(withFiles());
    vault.set(snapshot());
    await vi.waitFor(() => expect(recall).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(embedRest).not.toHaveBeenCalled();
    useNamedQueryStore
      .getState()
      .upsert({ id: "q-sink", handle: "near_ideas", producer: { kind: "sink", text: "ideas", scope: "attached-scene" } } as NamedQuery);
    await vi.waitFor(() => expect(embedRest).toHaveBeenCalledOnce());
    finish(pass(EMBEDDING, 1));
    await vi.waitFor(() => expect(replaceVaultBundle).toHaveBeenCalledOnce());
    stop();
    useNamedQueryStore.getState().clear();
  });

  it("imports the structure at once, then re-reads the vault with its meaning once the notes are embedded", async () => {
    vi.mocked(recall).mockResolvedValue(recalled(["k1"]));
    let finish!: (result: ReturnType<typeof pass>) => void;
    vi.mocked(embedRest).mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const stop = startHostVaultSync(withFiles());
    vault.set(snapshot());
    await vi.waitFor(() => expect(importVaultBundle).toHaveBeenCalledOnce());
    expect(vi.mocked(importVaultBundle).mock.calls[0]![0].embedding).toBeUndefined();
    await vi.waitFor(() => expect(embedRest).toHaveBeenCalledOnce());
    expect(replaceVaultBundle).not.toHaveBeenCalled();
    finish(pass(EMBEDDING, 1));
    await vi.waitFor(() => expect(replaceVaultBundle).toHaveBeenCalledOnce());
    expect(vi.mocked(replaceVaultBundle).mock.calls[0]![1].embedding).toBe(EMBEDDING);
    stop();
  });

  it("shows the cached meaning with the structure and loads no model when every note is cached", async () => {
    vi.mocked(recall).mockResolvedValue(recalled([], EMBEDDING));
    const stop = startHostVaultSync(withFiles());
    vault.set(snapshot());
    await vi.waitFor(() => expect(importVaultBundle).toHaveBeenCalledOnce());
    expect(vi.mocked(importVaultBundle).mock.calls[0]![0].embedding).toBe(EMBEDDING);
    expect(embedRest).not.toHaveBeenCalled();
    stop();
  });

  it("keeps the structure when the model will not load, and tries again only when the view opens again", async () => {
    vi.mocked(recall).mockResolvedValue(recalled(["k1"]));
    vi.mocked(embedRest).mockResolvedValue(pass(null, 0, ["k1"], false));
    const stop = startHostVaultSync(withFiles());
    vault.set(snapshot());
    await vi.waitFor(() => expect(embedRest).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalled());
    vault.set(snapshot("# Edited"));
    await vi.waitFor(() => expect(replaceVaultBundle).toHaveBeenCalledOnce());
    expect(embedRest).toHaveBeenCalledOnce();
    stop();

    const again = startHostVaultSync(withFiles());
    vault.set(snapshot("# Edited again"));
    await vi.waitFor(() => expect(embedRest).toHaveBeenCalledTimes(2));
    again();
  });

  it("tries the pass again at once when the host fetched its files (Similar turned on in its settings, ticket 037)", async () => {
    vi.mocked(recall).mockResolvedValue(recalled(["k1"]));
    vi.mocked(embedRest).mockResolvedValueOnce(pass(null, 0, ["k1"], false)).mockResolvedValue(pass(vectorsFor("k1"), 1));
    let ready: () => void = () => undefined;
    const stopListening = vi.fn();
    const host: HostPort = {
      ...withFiles(),
      onAssetsReady: (listener) => {
        ready = listener;
        return stopListening;
      },
    };
    const stop = startHostVaultSync(host);
    vault.set(snapshot());
    await vi.waitFor(() => expect(embedRest).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalled());

    ready();
    await vi.waitFor(() => expect(embedRest).toHaveBeenCalledTimes(2));
    stop();
    expect(stopListening).toHaveBeenCalledOnce();
  });

  it("stops the pass in flight when the app leaves the host, and shows nothing of it", async () => {
    vi.mocked(recall).mockResolvedValue(recalled(["k1"]));
    let signal: AbortSignal | undefined;
    vi.mocked(embedRest).mockImplementation((_known, given) => {
      signal = given;
      return new Promise((_resolve, reject) => given!.addEventListener("abort", () => reject(new DOMException("stopped", "AbortError"))));
    });
    const stop = startHostVaultSync(withFiles());
    vault.set(snapshot());
    await vi.waitFor(() => expect(embedRest).toHaveBeenCalledOnce());
    stop();
    expect(signal?.aborted).toBe(true);
    await Promise.resolve();
    expect(replaceVaultBundle).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("drops a pass that a newer read overtook, and shows the newer one's", async () => {
    vi.mocked(recall).mockResolvedValue(recalled(["k1"]));
    const passes: ((result: ReturnType<typeof pass>) => void)[] = [];
    vi.mocked(embedRest).mockImplementation(() => new Promise((resolve) => passes.push(resolve)));
    const stop = startHostVaultSync(withFiles());
    vault.set(snapshot());
    await vi.waitFor(() => expect(passes).toHaveLength(1));
    vault.set(snapshot("# Edited"));
    await vi.waitFor(() => expect(replaceVaultBundle).toHaveBeenCalledOnce());
    passes[0]!(pass(EMBEDDING, 1));
    await vi.waitFor(() => expect(passes).toHaveLength(2));
    const newer = { ...EMBEDDING, vectors: { "a.md": "AQ==" } };
    passes[1]!(pass(newer, 1));
    await vi.waitFor(() => expect(replaceVaultBundle).toHaveBeenCalledTimes(2));
    expect(vi.mocked(replaceVaultBundle).mock.calls[1]![1].embedding).toBe(newer);
    stop();
  });
  it("counts a model that would not load as failed, even with cached vectors, and says nothing is ready", async () => {
    // One note cached, one missing; the model will not load, so embedVault gives the cached one back.
    vi.mocked(recall).mockResolvedValue(recalled(["k2"], EMBEDDING, ["k1"]));
    vi.mocked(embedRest).mockResolvedValue(pass(EMBEDDING, 0, ["k2"], false));
    const stop = startHostVaultSync(withFiles());
    vault.set(snapshot());
    await vi.waitFor(() => expect(embedRest).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalled());
    // Even an edit that leaves a new note without a vector starts no pass: the model is what failed.
    vi.mocked(recall).mockResolvedValue(recalled(["k2", "k3"], EMBEDDING, ["k1"]));
    vault.set(snapshot("# Edited"));
    await vi.waitFor(() => expect(replaceVaultBundle).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(embedRest).toHaveBeenCalledOnce();
    expect(console.debug).not.toHaveBeenCalledWith("Semantra: the vault's meaning is ready", expect.anything());
    stop();
  });

  it("skips a note the model chokes on until it changes, and still embeds other notes", async () => {
    vi.mocked(recall).mockResolvedValue(recalled(["good", "bad"]));
    vi.mocked(embedRest).mockResolvedValue(pass(EMBEDDING, 1, ["bad"]));
    const stop = startHostVaultSync(withFiles());
    vault.set(snapshot());
    await vi.waitFor(() => expect(replaceVaultBundle).toHaveBeenCalledOnce());
    expect(console.debug).not.toHaveBeenCalledWith("Semantra: the vault's meaning is ready", expect.anything());
    // The next edit leaves only the bad note missing: no new pass.
    vi.mocked(recall).mockResolvedValue(recalled(["bad"], EMBEDDING, ["good"]));
    vault.set(snapshot("# Edited"));
    await vi.waitFor(() => expect(replaceVaultBundle).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(embedRest).toHaveBeenCalledOnce();
    // An edit that changes another note embeds that one, without the bad note.
    vi.mocked(recall).mockResolvedValue(recalled(["bad", "new"], EMBEDDING, ["good"]));
    vi.mocked(embedRest).mockResolvedValue(pass(EMBEDDING, 1));
    vault.set(snapshot("# Edited again"));
    await vi.waitFor(() => expect(embedRest).toHaveBeenCalledTimes(2));
    const notes = vi.mocked(embedRest).mock.calls[1]![0].notes.map((entry) => entry.key);
    expect(notes).toEqual(["good", "new"]);
    stop();
  });

  it("starts no pass for a read that finishes after the app left the host", async () => {
    let answer!: (value: ReturnType<typeof recalled>) => void;
    vi.mocked(recall).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const stop = startHostVaultSync(withFiles());
    vault.set(snapshot());
    await vi.waitFor(() => expect(recall).toHaveBeenCalledOnce());
    stop();
    answer(recalled(["k1"]));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(embedRest).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
  });
  it("says ready for the whole vault, never while a skipped note has no vector", async () => {
    vi.mocked(recall).mockResolvedValue(recalled(["good", "bad"]));
    vi.mocked(embedRest).mockResolvedValue(pass(vectorsFor("good"), 1, ["bad"]));
    const stop = startHostVaultSync(withFiles());
    vault.set(snapshot());
    await vi.waitFor(() => expect(replaceVaultBundle).toHaveBeenCalledOnce());
    // An edit to another note: this pass misses nothing of its own, but "bad" still has no vector.
    vi.mocked(recall).mockResolvedValue(recalled(["bad", "new"], vectorsFor("good"), ["good"]));
    vi.mocked(embedRest).mockResolvedValue(pass(vectorsFor("good", "new"), 1, []));
    vault.set(snapshot("# Edited"));
    await vi.waitFor(() => expect(embedRest).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(replaceVaultBundle).toHaveBeenCalledTimes(3));
    expect(console.debug).not.toHaveBeenCalledWith(READY, expect.anything());
    // The bad note is edited (a new key) and embeds: now every note has its vector.
    vi.mocked(recall).mockResolvedValue(recalled(["fixed"], vectorsFor("good", "new"), ["good", "new"]));
    vi.mocked(embedRest).mockResolvedValue(pass(vectorsFor("good", "new", "fixed"), 1, []));
    vault.set(snapshot("# Edited again"));
    await vi.waitFor(() => expect(console.debug).toHaveBeenCalledWith(READY, { notes: 3 }));
    stop();
  });

  it("tells a note the model chokes on from a model that will not load: the note, once edited, embeds", async () => {
    // The model loads, but the only missing note gives no vector.
    vi.mocked(recall).mockResolvedValue(recalled(["bad"], vectorsFor("good"), ["good"]));
    vi.mocked(embedRest).mockResolvedValue(pass(vectorsFor("good"), 0, ["bad"]));
    const stop = startHostVaultSync(withFiles());
    vault.set(snapshot());
    await vi.waitFor(() => expect(embedRest).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalled());
    const warned = vi.mocked(console.warn).mock.calls.map(([message]) => String(message));
    expect(warned.some((message) => message.includes("would not load"))).toBe(false);
    expect(warned.some((message) => message.includes("1 note could not be embedded"))).toBe(true);
    // The skipped note is edited: its text, so its key, changed, and the next pass embeds it.
    vi.mocked(recall).mockResolvedValue(recalled(["bad-edited"], vectorsFor("good"), ["good"]));
    vi.mocked(embedRest).mockResolvedValue(pass(vectorsFor("good", "bad-edited"), 1, []));
    vault.set(snapshot("# Edited"));
    await vi.waitFor(() => expect(embedRest).toHaveBeenCalledTimes(2));
    expect(vi.mocked(embedRest).mock.calls[1]![0].missing).toEqual(["bad-edited"]);
    await vi.waitFor(() => expect(console.debug).toHaveBeenCalledWith(READY, { notes: 2 }));
    stop();
  });

  it("starts the reopened view's pass when the closed view's pass ends after the reopen", async () => {
    vi.mocked(recall).mockResolvedValue(recalled(["k1"]));
    const passes: ((result: ReturnType<typeof pass>) => void)[] = [];
    // The old pass ignores its abort and settles late, as a load already under way does.
    vi.mocked(embedRest).mockImplementation(() => new Promise((resolve) => passes.push(resolve)));
    const stop = startHostVaultSync(withFiles());
    vault.set(snapshot());
    await vi.waitFor(() => expect(passes).toHaveLength(1));
    stop();
    const again = startHostVaultSync(withFiles());
    vault.set(snapshot("# Reopened"));
    await vi.waitFor(() => expect(importVaultBundle).toHaveBeenCalled());
    await vi.waitFor(() => expect(replaceVaultBundle).toHaveBeenCalledOnce());
    passes[0]!(pass(EMBEDDING, 1));
    await vi.waitFor(() => expect(passes).toHaveLength(2));
    passes[1]!(pass(EMBEDDING, 1));
    await vi.waitFor(() => expect(replaceVaultBundle).toHaveBeenCalledTimes(2));
    again();
  });
});
