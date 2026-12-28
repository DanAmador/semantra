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
vi.mock("@/entities/query/lib/importedConnector/embedNotice", () => ({
  embedNotice: { reading: vi.fn(), vaultReady: vi.fn(), readingStopped: vi.fn(), readingFailed: vi.fn(), unavailable: vi.fn(), reset: vi.fn() },
}));
vi.mock("./hostVaultMeaning", () => ({ recall: vi.fn(), embedRest: vi.fn() }));

import { embedRest, recall } from "./hostVaultMeaning";
import { askVaultMeaning, forgetHostVault, startHostVaultSync } from "./hostVaultSync";

import { embedNotice } from "@/entities/query/lib/importedConnector/embedNotice";
import { isMeaningPending } from "@/entities/query/lib/importedConnector/meaningPending";
import { replaceVaultBundle } from "@/features/obsidian-connector/obsidianDataset";
import { browserHost } from "@/shared/host/browserHost";
import { createHostValue, type HostPort } from "@/shared/host/hostPort";

const snapshot = (text = "# Note"): VaultIndexSnapshot => ({
  name: "V",
  notes: [{ path: "a.md", text, modified: 1, size: text.length, refs: [], tags: [] }],
});
const EMBEDDING: CorpusEmbedding = { model: "m", dtype: "q8", dims: 1, encoding: "int8-base64", vectors: { "a.md": "fw==" } };
const recalled = (missing: string[]) => ({
  notes: missing.map((key) => ({ path: `${key}.md`, text: key, digest: key, key })),
  vectors: new Map<string, string>(),
  missing,
  embedding: null,
});

/**
 * The owner's bug (2026-10-27): the host's embed pass had no UI. It reports its progress on the one
 * Similar notice, says when the meaning is published, and says to the sinks that the vault's meaning is
 * on its way (`meaningPending`), so one with nothing else to score waits for it.
 */
describe("the host vault's embed pass, said", () => {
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

  it("shows the pass's progress on the Similar notice, then ready once the meaning is published, and marks the vault's meaning pending until then", async () => {
    vi.mocked(recall).mockResolvedValue(recalled(["k1", "k2"]));
    let finish!: (value: Awaited<ReturnType<typeof embedRest>>) => void;
    vi.mocked(embedRest).mockImplementation((_known, _signal, onProgress) => {
      onProgress?.(37, 232);
      return new Promise((resolve) => (finish = resolve));
    });
    const stop = startHostVaultSync(withFiles());
    vault.set(snapshot());
    await vi.waitFor(() => expect(embedNotice.reading).toHaveBeenCalledWith(37, 232));
    // The pass starts at 0 of M, before the model is loaded.
    expect(embedNotice.reading).toHaveBeenNthCalledWith(1, 0, 2);
    expect(isMeaningPending("imported-vault-1")).toBe(true);
    expect(embedNotice.vaultReady).not.toHaveBeenCalled();

    finish({ loaded: true, embedding: { ...EMBEDDING, vectors: { "k1.md": "fw==", "k2.md": "fw==" } }, made: 2, unembedded: [] });
    await vi.waitFor(() => expect(embedNotice.vaultReady).toHaveBeenCalledWith(0));
    expect(replaceVaultBundle).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(isMeaningPending("imported-vault-1")).toBe(false));
    stop();
  });

  it("says a pass that left notes without a vector is not the whole vault's", async () => {
    vi.mocked(recall).mockResolvedValue(recalled(["k1", "k2"]));
    vi.mocked(embedRest).mockResolvedValue({ loaded: true, embedding: EMBEDDING, made: 1, unembedded: ["k2"] });
    const stop = startHostVaultSync(withFiles());
    vault.set(snapshot());
    await vi.waitFor(() => expect(embedNotice.vaultReady).toHaveBeenCalledWith(1));
    stop();
  });

  it("words a Worker that stopped after the model loaded, as a failure, and no longer waits", async () => {
    vi.mocked(recall).mockResolvedValue(recalled(["k1"]));
    vi.mocked(embedRest).mockResolvedValue({ loaded: false, embedding: null, made: 0, unembedded: ["k1"] });
    const stop = startHostVaultSync(withFiles());
    vault.set(snapshot());
    await vi.waitFor(() => expect(embedNotice.readingFailed).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(isMeaningPending("imported-vault-1")).toBe(false));
    stop();
  });

  it("words a pass that threw, and no longer waits", async () => {
    vi.mocked(recall).mockResolvedValue(recalled(["k1"]));
    const failure = new Error("out of memory");
    vi.mocked(embedRest).mockRejectedValue(failure);
    const stop = startHostVaultSync(withFiles());
    vault.set(snapshot());
    await vi.waitFor(() => expect(embedNotice.readingFailed).toHaveBeenCalledWith(failure));
    await vi.waitFor(() => expect(isMeaningPending("imported-vault-1")).toBe(false));
    // Said once, with the real reason: the generic "stopped or would not load" never replaces it.
    expect(embedNotice.readingFailed).toHaveBeenCalledTimes(1);
    expect(embedNotice.readingFailed).toHaveBeenCalledWith(failure);
    expect(embedNotice.vaultReady).not.toHaveBeenCalled();
    stop();
  });

  it("takes the progress away, and stops waiting, when the pass ends with nothing to publish", async () => {
    vi.mocked(recall).mockResolvedValue(recalled(["k1"]));
    vi.mocked(embedRest).mockResolvedValue({ loaded: true, embedding: null, made: 0, unembedded: ["k1"] });
    const stop = startHostVaultSync(withFiles());
    vault.set(snapshot());
    await vi.waitFor(() => expect(embedNotice.readingStopped).toHaveBeenCalled());
    await vi.waitFor(() => expect(isMeaningPending("imported-vault-1")).toBe(false));
    expect(embedNotice.vaultReady).not.toHaveBeenCalled();
    stop();
  });

  it("stops waiting, and shows no progress, when the app leaves the host", async () => {
    vi.mocked(recall).mockResolvedValue(recalled(["k1"]));
    vi.mocked(embedRest).mockImplementation(
      (_known, given) => new Promise((_resolve, reject) => given!.addEventListener("abort", () => reject(new DOMException("stopped", "AbortError")))),
    );
    const stop = startHostVaultSync(withFiles());
    vault.set(snapshot());
    await vi.waitFor(() => expect(embedRest).toHaveBeenCalledOnce());
    expect(isMeaningPending("imported-vault-1")).toBe(true);
    stop();
    await vi.waitFor(() => expect(isMeaningPending("imported-vault-1")).toBe(false));
    // The progress notice is taken away, and nothing is worded as a failure.
    expect(embedNotice.readingStopped).toHaveBeenCalled();
    expect(embedNotice.readingFailed).not.toHaveBeenCalled();
  });
});
