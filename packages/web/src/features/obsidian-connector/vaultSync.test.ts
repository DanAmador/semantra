import type { CorpusEmbedding, VaultBundle, VaultEntry, VaultFile } from "@semantra/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PickedVault, VaultRead } from "./vaultDirectory";

const mocks = vi.hoisted(() => ({
  readVaultFiles: vi.fn(),
  rememberVault: vi.fn(),
  recallVault: vi.fn(),
  ensureVaultPermission: vi.fn(),
  rememberVectors: vi.fn(),
  recallVectors: vi.fn(),
  pruneVectors: vi.fn(),
  embedVault: vi.fn(),
  importVaultBundle: vi.fn(),
  replaceVaultBundle: vi.fn(),
  keepFileSources: vi.fn(),
}));

// The real module is spread in so the walk's own comparator is what `vaultSync` sorts with; only the
// parts that touch a folder or IndexedDB are replaced.
vi.mock("./vaultDirectory", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./vaultDirectory")>()),
  readVaultFiles: mocks.readVaultFiles,
  rememberVault: mocks.rememberVault,
  recallVault: mocks.recallVault,
  ensureVaultPermission: mocks.ensureVaultPermission,
  rememberVectors: mocks.rememberVectors,
  recallVectors: mocks.recallVectors,
  pruneVectors: mocks.pruneVectors,
}));
vi.mock("./vaultFileSources", () => ({ keepFileSources: mocks.keepFileSources }));
// The real notes and keys (pure), so the cache is asked for the keys a real sync asks for; only the
// embed pass itself is replaced.
vi.mock("./vaultEmbedding", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./vaultEmbedding")>()),
  embedVault: mocks.embedVault,
}));
vi.mock("./obsidianDataset", () => ({
  importVaultBundle: mocks.importVaultBundle,
  replaceVaultBundle: mocks.replaceVaultBundle,
}));
// `readVault` stays the real one, wrapped only so one test can say a note failed to parse.
vi.mock("@semantra/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@semantra/core")>();
  return { ...actual, readVault: vi.fn(actual.readVault) };
});

const core = await import("@semantra/core");
const { bringInVault, refreshVault, VaultHasNoNotes, VaultUnreachable } = await import("./vaultSync");
const { embeddableNotes } = await import("./vaultEmbedding");
const { termDocOf } = await import("@/entities/query/lib/importedConnector/termDocs");

const file = (path: string, text: string): VaultFile => ({ path, text, modified: 1700000000000, size: text.length });
const FILES = [file("A.md", "# A\n\nSee [[B]].\n"), file("B.md", "# B\n")];

const embedding: CorpusEmbedding = {
  model: "m",
  dtype: "q8",
  dims: 2,
  encoding: "int8-base64",
  vectors: { "A.md": "AA==", "B.md": "AQ==" },
};
const handle = { kind: "directory", name: "Vault" } as unknown as FileSystemDirectoryHandle;
/** The notes a sync of FILES embeds, with the content keys the vector cache is read and written by. */
const NOTES = embeddableNotes(core.readVault("Vault", FILES), FILES);
const KEY_A = NOTES.find((note) => note.path === "A.md")!.key;
const KEY_B = NOTES.find((note) => note.path === "B.md")!.key;
/** A's vector was kept by an earlier sync; B's is what this sync embeds and writes back. */
const recalled = () => ({ vectors: new Map([[KEY_A, "AA=="]]), stale: new Set<string>() });
const written = { [KEY_B]: "AQ==" };

const GRAPH: VaultEntry = { path: "data/graph.json", size: 2, modified: 1700000000000 };
const GRAPH_SOURCE = { kind: "file", name: "graph.json" } as unknown as FileSystemFileHandle;
const readOf = (
  files: VaultFile[] = FILES,
  unreadable: string[] = [],
  entries: VaultEntry[] = [],
  cut = 0,
  ignored = 0,
): VaultRead => ({
  files,
  unreadable,
  entries,
  cut,
  ignored,
  sources: new Map(entries.map((entry) => [entry.path, GRAPH_SOURCE])),
});
const picked = (files: VaultFile[] = FILES, unreadable: string[] = [], entries: VaultEntry[] = []): PickedVault => ({
  name: "Picked",
  ...readOf(files, unreadable, entries),
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.readVaultFiles.mockImplementation(async () => readOf());
  mocks.rememberVault.mockResolvedValue(undefined);
  mocks.recallVault.mockResolvedValue(handle);
  mocks.ensureVaultPermission.mockResolvedValue(true);
  mocks.rememberVectors.mockResolvedValue(undefined);
  mocks.recallVectors.mockImplementation(async () => recalled());
  mocks.pruneVectors.mockResolvedValue(undefined);
  mocks.embedVault.mockResolvedValue(embedding);
  mocks.importVaultBundle.mockResolvedValue("ds-1");
  mocks.replaceVaultBundle.mockResolvedValue(undefined);
});

describe("bringInVault with a handle", () => {
  it("remembers a term doc for each note it reads, for Similar to rank with (059)", async () => {
    const unique = [file("Q.md", "# Q\n\nQuokkas live on Rottnest.\n")];
    mocks.readVaultFiles.mockImplementation(async () => readOf(unique));
    const digest = embeddableNotes(core.readVault("Vault", unique), unique)[0]!.digest;
    expect(termDocOf(digest)).toBeUndefined();
    await bringInVault({ handle });
    expect(termDocOf(digest)).toBeDefined();
  });

  it("imports with the handle, remembers the folder and its vectors, and reports what it found", async () => {
    const synced = await bringInVault({ handle });
    expect(synced).toEqual({
      kind: "done",
      datasetId: "ds-1",
      name: "Vault",
      notes: 2,
      cut: 0,
      ignored: 0,
      links: 1,
      unreadable: [],
      meaning: true,
      kept: "saved",
    });
    const [bundle, importedWith] = mocks.importVaultBundle.mock.calls[0]!;
    expect(importedWith).toBe(handle);
    expect((bundle as VaultBundle).embedding).toBe(embedding);
    expect(mocks.rememberVault).toHaveBeenCalledWith("ds-1", handle);
    // Only what this sync embedded is written: A's vector was recalled and is recent.
    expect(mocks.rememberVectors).toHaveBeenCalledWith(written, expect.any(Number));
    expect(mocks.pruneVectors).toHaveBeenCalledTimes(1);
  });

  it("reads the vector cache for every note on a first bring-in, and passes progress and the signal through", async () => {
    const controller = new AbortController();
    const onProgress = vi.fn();
    await bringInVault({ handle }, { signal: controller.signal, onProgress });
    expect(mocks.recallVectors).toHaveBeenCalledWith(NOTES.map((note) => note.key), expect.any(Number));
    expect(mocks.embedVault).toHaveBeenCalledWith(NOTES, {
      signal: controller.signal,
      onProgress,
      cached: new Map([[KEY_A, "AA=="]]),
    });
  });

  it("embeds nothing and writes nothing when every note was embedded before, as in a new session", async () => {
    mocks.recallVectors.mockResolvedValue({ vectors: new Map([[KEY_A, "AA=="], [KEY_B, "AQ=="]]), stale: new Set() });
    await bringInVault({ handle });
    expect(mocks.embedVault.mock.calls[0]![1].cached).toEqual(new Map([[KEY_A, "AA=="], [KEY_B, "AQ=="]]));
    expect(mocks.rememberVectors).toHaveBeenCalledWith({}, expect.any(Number));
  });

  it("writes a used vector again when it is old enough for the prune to reach, so it is spared", async () => {
    mocks.recallVectors.mockResolvedValue({ vectors: new Map([[KEY_A, "AA=="]]), stale: new Set([KEY_A]) });
    await bringInVault({ handle });
    expect(mocks.rememberVectors).toHaveBeenCalledWith({ [KEY_A]: "AA==", [KEY_B]: "AQ==" }, expect.any(Number));
  });

  it("still succeeds when the prune fails, since it only leaves old vectors for the next one", async () => {
    mocks.pruneVectors.mockRejectedValue(new Error("prune failed"));
    expect(await bringInVault({ handle })).toMatchObject({ kind: "done", kept: "saved" });
  });

  it("counts only links between notes, never a folder holding a note or a note's tag", async () => {
    const foldered = [
      file("efforts/map.md", "# Map\n\n[One](issues/1-one.md) #design\n"),
      file("efforts/issues/1-one.md", "# One\n"),
      file("efforts/issues/2-two.md", "# Two\n"),
    ];
    mocks.readVaultFiles.mockResolvedValue(readOf(foldered));
    const synced = await bringInVault({ handle });
    // `efforts` contains map.md and `issues`, `issues` its two notes, map.md is tagged: none count.
    expect(synced).toMatchObject({ notes: 3, links: 1 });
  });

  // F14: a Canvas holding a card is not a link between notes.
  it("counts no link for a Canvas holding cards", async () => {
    const board = JSON.stringify({
      nodes: [
        { id: "n1", type: "file", file: "a/one.md", x: 0, y: 0, width: 1, height: 1 },
        { id: "n2", type: "text", text: "An idea", x: 0, y: 0, width: 1, height: 1 },
      ],
      edges: [],
    });
    mocks.readVaultFiles.mockResolvedValue(readOf([file("a/one.md", "# One\n"), file("board.canvas", board)]));
    expect(await bringInVault({ handle })).toMatchObject({ notes: 1, links: 0 });
  });

  it("counts zero links for a foldered vault whose notes link to nothing", async () => {
    mocks.readVaultFiles.mockResolvedValue(readOf([file("a/one.md", "# One\n"), file("a/b/two.md", "# Two\n")]));
    expect(await bringInVault({ handle })).toMatchObject({ notes: 2, links: 0 });
  });

  it("names the folder when a picked folder cannot be listed, and imports nothing", async () => {
    mocks.readVaultFiles.mockRejectedValue(new Error("NotFoundError"));
    const error = await bringInVault({ handle }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(VaultUnreachable);
    expect((error as InstanceType<typeof VaultUnreachable>).vault).toBe("Vault");
    expect(mocks.importVaultBundle).not.toHaveBeenCalled();
    expect(mocks.rememberVault).not.toHaveBeenCalled();
  });

  it("still succeeds, saying it was not kept, when the folder cannot be remembered", async () => {
    mocks.rememberVault.mockRejectedValue(new Error("quota"));
    const synced = await bringInVault({ handle });
    expect(synced).toMatchObject({ kind: "done", datasetId: "ds-1", kept: "failed" });
    expect(mocks.importVaultBundle).toHaveBeenCalledTimes(1);
  });

  it("still succeeds, saying it was not kept, when the vectors cannot be remembered", async () => {
    mocks.rememberVectors.mockRejectedValue(new Error("quota"));
    expect(await bringInVault({ handle })).toMatchObject({ kind: "done", kept: "failed" });
    expect(mocks.rememberVault).toHaveBeenCalledTimes(1);
  });

  it("remembers the folder for the Dataset it re-read in place, so picking it again matches again", async () => {
    mocks.importVaultBundle.mockResolvedValue("existing-ds");
    await bringInVault({ handle });
    expect(mocks.rememberVault).toHaveBeenCalledWith("existing-ds", handle);
  });

  it("imports the structure alone when no meaning could be made, and keeps the folder", async () => {
    mocks.embedVault.mockResolvedValue(null);
    const synced = await bringInVault({ handle });
    expect(synced).toMatchObject({ kind: "done", meaning: false, kept: "saved" });
    expect(mocks.importVaultBundle.mock.calls[0]![0]).not.toHaveProperty("embedding");
    expect(mocks.rememberVault).toHaveBeenCalledWith("ds-1", handle);
    expect(mocks.rememberVectors).not.toHaveBeenCalled();
  });

  it("refuses a folder with no notes before embedding or importing anything", async () => {
    mocks.readVaultFiles.mockResolvedValue(readOf([], []));
    await expect(bringInVault({ handle })).rejects.toBeInstanceOf(VaultHasNoNotes);
    await expect(bringInVault({ handle })).rejects.toThrow("No notes were found in Vault.");
    expect(mocks.embedVault).not.toHaveBeenCalled();
    expect(mocks.importVaultBundle).not.toHaveBeenCalled();
    expect(mocks.rememberVault).not.toHaveBeenCalled();
  });

  it("refuses a folder whose every note failed to parse as one with no notes", async () => {
    vi.mocked(core.readVault).mockReturnValueOnce({
      vault: { name: "Vault", format: "vault", notes: 0, skipped: ["A.md"] },
      nodes: [],
      links: [],
    });
    await expect(bringInVault({ handle })).rejects.toBeInstanceOf(VaultHasNoNotes);
    expect(mocks.importVaultBundle).not.toHaveBeenCalled();
  });

  it("merges the files and folders it could not read with the notes that failed to parse, sorted and unique", async () => {
    mocks.readVaultFiles.mockResolvedValue(readOf(FILES, ["locked/", "b-broken.md", "Z.md"]));
    const real = (await vi.importActual<typeof import("@semantra/core")>("@semantra/core")).readVault(
      "Vault",
      FILES,
    );
    vi.mocked(core.readVault).mockReturnValueOnce({
      ...real,
      vault: { ...real.vault, skipped: ["Z.md", "a-bad.md"] },
    });
    const synced = await bringInVault({ handle });
    expect(synced.unreadable).toEqual(["Z.md", "a-bad.md", "b-broken.md", "locked/"]);
  });
});

describe("bringInVault with a plain pick", () => {
  it("imports with no handle, remembers no folder, keeps its vectors and says it was not kept", async () => {
    const synced = await bringInVault({ picked: picked() });
    expect(synced).toMatchObject({ kind: "done", name: "Picked", notes: 2, meaning: true, kept: "not-kept" });
    expect(synced).not.toHaveProperty("lost");
    expect(mocks.readVaultFiles).not.toHaveBeenCalled();
    expect(mocks.importVaultBundle).toHaveBeenCalledTimes(1);
    expect(mocks.importVaultBundle.mock.calls[0]![1]).toBeUndefined();
    expect(mocks.rememberVault).not.toHaveBeenCalled();
    // The vectors are kept by content, not by folder, so a plain pick keeps them too (A.2 ruling).
    expect(mocks.recallVectors).toHaveBeenCalledWith(NOTES.map((note) => note.key), expect.any(Number));
    expect(mocks.rememberVectors).toHaveBeenCalledWith(written, expect.any(Number));
  });

  it("does not report a failed vectors write on a plain pick, which keeps nothing it could promise", async () => {
    mocks.rememberVectors.mockRejectedValue(new Error("quota"));
    const synced = await bringInVault({ picked: picked() });
    expect(synced).toMatchObject({ kind: "done", kept: "not-kept" });
    expect(synced).not.toHaveProperty("lost");
  });

  it("carries the pick's unreadable files into the result", async () => {
    const synced = await bringInVault({ picked: picked(FILES, ["x.md"]) });
    expect(synced.unreadable).toEqual(["x.md"]);
  });

  it("refuses a pick with no notes, naming a folder when the pick has no name", async () => {
    await expect(bringInVault({ picked: { ...picked([], []), name: "" } })).rejects.toThrow(
      "No notes were found in that folder.",
    );
  });

  it("brings in a folder of files and no notes, as a Dataset of file nodes, and keeps where each file came from", async () => {
    const synced = await bringInVault({ picked: picked([], [], [GRAPH]) });
    expect(synced).toMatchObject({ kind: "done", notes: 0, files: 1, cut: 0 });
    const bundle = mocks.importVaultBundle.mock.calls[0]![0] as VaultBundle;
    expect(bundle.vault).toMatchObject({ notes: 0, files: 1 });
    expect(mocks.embedVault).toHaveBeenCalledWith([], expect.anything());
    expect(mocks.keepFileSources).toHaveBeenCalledWith("ds-1", new Map([[GRAPH.path, GRAPH_SOURCE]]));
  });

  it("refuses an empty folder as before, and keeps no sources", async () => {
    await expect(bringInVault({ picked: picked([], [], []) })).rejects.toBeInstanceOf(VaultHasNoNotes);
    expect(mocks.importVaultBundle).not.toHaveBeenCalled();
    expect(mocks.keepFileSources).not.toHaveBeenCalled();
  });

  it("reports the files the cap left out", async () => {
    mocks.readVaultFiles.mockResolvedValue(readOf(FILES, [], [GRAPH], 3));
    expect(await bringInVault({ handle })).toMatchObject({ kind: "done", cut: 3 });
  });

  it("reports what the folder's .gitignore left out, for a handle and for a pick", async () => {
    mocks.readVaultFiles.mockResolvedValue(readOf(FILES, [], [GRAPH], 0, 4));
    expect(await bringInVault({ handle })).toMatchObject({ kind: "done", ignored: 4 });
    expect(await bringInVault({ picked: { ...picked(), ignored: 2 } })).toMatchObject({ kind: "done", ignored: 2 });
  });
});

describe("refreshVault", () => {
  it("keeps the sources of the files it listed, for the Dataset it replaced", async () => {
    mocks.recallVault.mockResolvedValue(handle);
    mocks.ensureVaultPermission.mockResolvedValue(true);
    mocks.readVaultFiles.mockResolvedValue(readOf(FILES, [], [GRAPH], 2));
    expect(await refreshVault("ds-1")).toMatchObject({ kind: "done", cut: 2, ignored: 0 });
    expect(mocks.keepFileSources).toHaveBeenCalledWith("ds-1", new Map([[GRAPH.path, GRAPH_SOURCE]]));
  });

  it("asks to pick again when no folder was remembered, and reads nothing", async () => {
    mocks.recallVault.mockResolvedValue(null);
    expect(await refreshVault("ds-1")).toEqual({ kind: "needs-pick" });
    expect(mocks.ensureVaultPermission).not.toHaveBeenCalled();
    expect(mocks.readVaultFiles).not.toHaveBeenCalled();
    expect(mocks.importVaultBundle).not.toHaveBeenCalled();
    expect(mocks.replaceVaultBundle).not.toHaveBeenCalled();
  });

  it("asks for permission again when the grant was refused, and reads nothing", async () => {
    mocks.ensureVaultPermission.mockResolvedValue(false);
    expect(await refreshVault("ds-1")).toEqual({ kind: "needs-permission" });
    expect(mocks.readVaultFiles).not.toHaveBeenCalled();
  });

  it("calls a permission check that throws an unreachable vault, so the pane offers to pick it again", async () => {
    const cause = new Error("no gesture");
    mocks.ensureVaultPermission.mockRejectedValue(cause);
    const error = await refreshVault("ds-1").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(VaultUnreachable);
    expect((error as InstanceType<typeof VaultUnreachable>).vault).toBe("Vault");
    expect((error as Error).cause).toBe(cause);
    expect(mocks.readVaultFiles).not.toHaveBeenCalled();
    expect(mocks.replaceVaultBundle).not.toHaveBeenCalled();
  });

  it("embeds only what changed, replaces the Dataset in place and keeps the new vectors", async () => {
    const onProgress = vi.fn();
    const synced = await refreshVault("ds-1", { onProgress });
    const cached = new Map([[KEY_A, "AA=="]]);
    expect(mocks.recallVectors).toHaveBeenCalledWith(NOTES.map((note) => note.key), expect.any(Number));
    expect(mocks.embedVault).toHaveBeenCalledWith(NOTES, { signal: undefined, onProgress, cached });
    const [id, bundle] = mocks.replaceVaultBundle.mock.calls[0]!;
    expect(id).toBe("ds-1");
    expect((bundle as VaultBundle).embedding).toBe(embedding);
    expect((bundle as VaultBundle).vault.name).toBe("Vault");
    expect(mocks.rememberVectors).toHaveBeenCalledWith(written, expect.any(Number));
    expect(mocks.pruneVectors).toHaveBeenCalledTimes(1);
    expect(mocks.rememberVault).not.toHaveBeenCalled();
    expect(mocks.importVaultBundle).not.toHaveBeenCalled();
    expect(synced).toEqual({
      kind: "done",
      datasetId: "ds-1",
      name: "Vault",
      notes: 2,
      cut: 0,
      ignored: 0,
      links: 1,
      unreadable: [],
      meaning: true,
      kept: "saved",
    });
  });

  it("replaces with the structure alone when no meaning could be made", async () => {
    mocks.embedVault.mockResolvedValue(null);
    const synced = await refreshVault("ds-1");
    expect(mocks.replaceVaultBundle.mock.calls[0]![1]).not.toHaveProperty("embedding");
    expect(mocks.rememberVectors).not.toHaveBeenCalled();
    expect(synced).toMatchObject({ meaning: false, kept: "saved" });
  });

  it("says the vectors were not kept when they cannot be, after the Dataset was replaced", async () => {
    mocks.rememberVectors.mockRejectedValue(new Error("quota"));
    expect(await refreshVault("ds-1")).toMatchObject({ kind: "done", kept: "failed" });
    expect(mocks.replaceVaultBundle).toHaveBeenCalledTimes(1);
  });

  it("will not blank the Dataset when the vault has been emptied or moved", async () => {
    mocks.readVaultFiles.mockResolvedValue(readOf([], []));
    await expect(refreshVault("ds-1")).rejects.toBeInstanceOf(VaultHasNoNotes);
    expect(mocks.embedVault).not.toHaveBeenCalled();
    expect(mocks.replaceVaultBundle).not.toHaveBeenCalled();
  });

  it("names the folder and leaves the Dataset alone when the folder can no longer be read", async () => {
    mocks.readVaultFiles.mockRejectedValue(new Error("NotFoundError"));
    await expect(refreshVault("ds-1")).rejects.toThrow("Vault could not be read. It may have been moved or deleted.");
    expect(mocks.replaceVaultBundle).not.toHaveBeenCalled();
  });

  it("rejects with the read's own message when the Dataset cannot be replaced", async () => {
    mocks.replaceVaultBundle.mockRejectedValue(new Error("does not have the shape Obsidian reads"));
    await expect(refreshVault("ds-1")).rejects.toThrow("does not have the shape Obsidian reads");
    expect(mocks.rememberVectors).not.toHaveBeenCalled();
  });
});

describe("aborting", () => {
  it("rejects before importing anything when aborted during the embed pass", async () => {
    const controller = new AbortController();
    mocks.embedVault.mockImplementation(async () => {
      controller.abort();
      return embedding;
    });
    await expect(bringInVault({ handle }, { signal: controller.signal })).rejects.toThrow();
    expect(mocks.importVaultBundle).not.toHaveBeenCalled();
    expect(mocks.rememberVault).not.toHaveBeenCalled();
    expect(mocks.rememberVectors).not.toHaveBeenCalled();
  });

  it("rejects when aborted before it starts, reading nothing", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(bringInVault({ handle }, { signal: controller.signal })).rejects.toThrow();
    expect(mocks.importVaultBundle).not.toHaveBeenCalled();
  });

  it("does not replace or remember anything on a Refresh aborted during the embed pass", async () => {
    const controller = new AbortController();
    mocks.embedVault.mockImplementation(async () => {
      controller.abort();
      return embedding;
    });
    await expect(refreshVault("ds-1", { signal: controller.signal })).rejects.toThrow();
    expect(mocks.replaceVaultBundle).not.toHaveBeenCalled();
    expect(mocks.rememberVectors).not.toHaveBeenCalled();
    expect(mocks.pruneVectors).not.toHaveBeenCalled();
  });
});

describe("bringInVault into a Dataset", () => {
  it("reads the picked folder into that Dataset in place, keeping its cached vectors, and imports nothing", async () => {
    const onProgress = vi.fn();
    const synced = await bringInVault({ handle }, { into: "ds-7", onProgress });
    expect(mocks.importVaultBundle).not.toHaveBeenCalled();
    const [id, bundle] = mocks.replaceVaultBundle.mock.calls[0]!;
    expect(id).toBe("ds-7");
    expect((bundle as VaultBundle).embedding).toBe(embedding);
    expect(mocks.recallVectors).toHaveBeenCalledWith(NOTES.map((note) => note.key), expect.any(Number));
    expect(mocks.embedVault).toHaveBeenCalledWith(NOTES, {
      signal: undefined,
      onProgress,
      cached: new Map([[KEY_A, "AA=="]]),
    });
    expect(synced).toEqual({
      kind: "done",
      datasetId: "ds-7",
      name: "Vault",
      notes: 2,
      cut: 0,
      ignored: 0,
      links: 1,
      unreadable: [],
      meaning: true,
      kept: "saved",
    });
  });

  it("remembers the folder against that Dataset, and the vectors it embedded by content", async () => {
    await bringInVault({ handle }, { into: "ds-7" });
    expect(mocks.rememberVault).toHaveBeenCalledWith("ds-7", handle);
    expect(mocks.rememberVectors).toHaveBeenCalledWith(written, expect.any(Number));
  });

  it("replaces with the structure alone, and remembers only the folder, when no meaning could be made", async () => {
    mocks.embedVault.mockResolvedValue(null);
    const synced = await bringInVault({ handle }, { into: "ds-7" });
    expect(mocks.replaceVaultBundle.mock.calls[0]![1]).not.toHaveProperty("embedding");
    expect(mocks.rememberVault).toHaveBeenCalledWith("ds-7", handle);
    expect(mocks.rememberVectors).not.toHaveBeenCalled();
    expect(synced).toMatchObject({ meaning: false, kept: "saved" });
  });

  it("says the folder was lost when it cannot be remembered, and tries no vectors", async () => {
    mocks.rememberVault.mockRejectedValue(new Error("quota"));
    expect(await bringInVault({ handle }, { into: "ds-7" })).toMatchObject({ datasetId: "ds-7", kept: "failed", lost: "folder" });
    expect(mocks.replaceVaultBundle).toHaveBeenCalledTimes(1);
    expect(mocks.rememberVectors).not.toHaveBeenCalled();
  });

  it("says only the meaning was lost when the vectors cannot be remembered", async () => {
    mocks.rememberVectors.mockRejectedValue(new Error("quota"));
    expect(await bringInVault({ handle }, { into: "ds-7" })).toMatchObject({ kept: "failed", lost: "meaning" });
  });

  it("replaces from a plain pick and remembers no folder, only the vectors by content", async () => {
    const synced = await bringInVault({ picked: picked() }, { into: "ds-7" });
    expect(mocks.replaceVaultBundle.mock.calls[0]![0]).toBe("ds-7");
    expect(mocks.importVaultBundle).not.toHaveBeenCalled();
    expect(mocks.rememberVault).not.toHaveBeenCalled();
    expect(mocks.rememberVectors).toHaveBeenCalledWith(written, expect.any(Number));
    expect(synced).toMatchObject({ datasetId: "ds-7", name: "Picked", kept: "not-kept" });
    expect(synced).not.toHaveProperty("lost");
  });

  it("refuses a folder with no notes before replacing anything", async () => {
    mocks.readVaultFiles.mockResolvedValue(readOf([], []));
    await expect(bringInVault({ handle }, { into: "ds-7" })).rejects.toBeInstanceOf(VaultHasNoNotes);
    expect(mocks.replaceVaultBundle).not.toHaveBeenCalled();
    expect(mocks.rememberVault).not.toHaveBeenCalled();
  });

  it("refuses a folder that cannot be listed before replacing anything", async () => {
    mocks.readVaultFiles.mockRejectedValue(new Error("NotFoundError"));
    await expect(bringInVault({ handle }, { into: "ds-7" })).rejects.toThrow("Vault could not be read.");
    expect(mocks.replaceVaultBundle).not.toHaveBeenCalled();
  });
});

describe("what a failed keep lost", () => {
  it("says the folder was lost on a bring-in whose folder could not be remembered", async () => {
    mocks.rememberVault.mockRejectedValue(new Error("quota"));
    expect(await bringInVault({ handle })).toMatchObject({ kept: "failed", lost: "folder" });
  });

  it("says only the meaning was lost on a bring-in whose vectors could not be remembered", async () => {
    mocks.rememberVectors.mockRejectedValue(new Error("quota"));
    expect(await bringInVault({ handle })).toMatchObject({ kept: "failed", lost: "meaning" });
  });

  it("says only the meaning was lost on a Refresh whose vectors could not be remembered", async () => {
    mocks.rememberVectors.mockRejectedValue(new Error("quota"));
    expect(await refreshVault("ds-1")).toMatchObject({ kept: "failed", lost: "meaning" });
  });
});
