import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  importGraphFile: vi.fn(async (..._args: unknown[]) => ({ sourceId: "ds-1" })),
  rereadImportedDataset: vi.fn(async (..._args: unknown[]) => ({ ok: true }) as { ok: boolean; message?: string }),
  openImportedSource: vi.fn(async (..._args: unknown[]) => undefined),
  onImported: vi.fn(),
  revealDatasets: vi.fn(),
  recallVault: vi.fn(async (_datasetId: string): Promise<FileSystemDirectoryHandle | null> => null),
}));
const { importGraphFile, openImportedSource, rereadImportedDataset, onImported, revealDatasets, recallVault } = mocks;

interface FakeDataset {
  id: string;
  readWith?: { id: string };
  files: { name: string; json: unknown }[];
}
let datasets: FakeDataset[] = [];

vi.mock("@/features/datasets/model/importGraph", () => ({
  importGraphFile: mocks.importGraphFile,
  openImportedSource: mocks.openImportedSource,
}));
vi.mock("@/features/datasets/model/rereadDataset", () => ({ rereadImportedDataset: mocks.rereadImportedDataset }));
vi.mock("@/features/datasets/ui/announceImported", () => ({ announceImported: mocks.onImported }));
vi.mock("@/features/datasets/drawer/datasetsDrawerStore", () => ({
  useDatasetsDrawerStore: { getState: () => ({ revealDatasets: mocks.revealDatasets }) },
}));
vi.mock("@/entities/query/lib/importedConnector/datasetStore", () => ({
  getImportedDataset: (id: string) => datasets.find((dataset) => dataset.id === id),
  allImportedDatasets: () => datasets,
}));
vi.mock("./vaultDirectory", () => ({ recallVault: mocks.recallVault }));

import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";

const { importVaultBundle, isObsidianDataset, readVaultBundle, replaceVaultBundle, vaultDatasetName } =
  await import("./obsidianDataset");

const bundle = (name: string) => ({
  vault: { name, format: "vault" as const, notes: 1 },
  nodes: [{ path: "a.md", label: "A", kind: "note", group: "" }],
  links: [],
});

/** A remembered folder handle that says whether it is the folder being picked. */
const handleThat = (same: boolean | "rejects" | "throws") =>
  ({
    isSameEntry: vi.fn(async () => {
      if (same === "rejects") throw new Error("handle went stale");
      return same;
    }),
    ...(same === "throws"
      ? {
          isSameEntry: () => {
            throw new Error("not a handle");
          },
        }
      : {}),
  }) as unknown as FileSystemDirectoryHandle;

const picked = handleThat(true);
const vaultDataset = (id: string, name = "Second Brain"): FakeDataset => ({
  id,
  readWith: { id: "obsidian" },
  files: [{ name: `${name}.vault.json`, json: bundle(name) }],
});

describe("obsidianDataset", () => {
  beforeEach(() => {
    datasets = [];
    vi.clearAllMocks();
    recallVault.mockResolvedValue(null);
    rereadImportedDataset.mockResolvedValue({ ok: true });
  });

  it("names a vault Dataset after the vault", () => {
    expect(vaultDatasetName("Second Brain")).toBe("Vault · Second Brain");
  });

  it("keeps the embedding's digests in the file text a Save uploads, and no word counts (059)", async () => {
    const { termDoc } = await import("@semantra/core");
    const withDigests = { ...bundle("Second Brain"), embedding: { model: "m", dtype: "q8", dims: 1, encoding: "int8-base64" as const, vectors: { "a.md": "fw==" }, digests: { "a.md": "0123456789abcdef" } } };
    await importVaultBundle(withDigests, picked);
    const text = (importGraphFile.mock.calls[0]![0] as { text: string }).text;
    expect(text).toContain('"digests":{"a.md":"0123456789abcdef"}');
    // A term doc is `{ length, counts }`: nothing of the kind is in the file.
    expect(Object.keys(termDoc("war war aid"))).toEqual(["length", "counts"]);
    expect(text).not.toContain("counts");
  });

  it("imports a bundle through the one import path, read with the Obsidian mapping", async () => {
    const id = await importVaultBundle(bundle("Second Brain"), picked);
    expect(id).toBe("ds-1");
    expect(importGraphFile).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Second Brain.vault.json", datasetName: "Vault · Second Brain" }),
      { readWith: "obsidian" },
      { load: undefined },
    );
    expect(onImported).toHaveBeenCalled();
  });

  it("never lets a vault name carry a path separator or other unsafe character into the file name", async () => {
    await importVaultBundle(bundle('a/b\\c:d*e?f"g<h>i|j'));
    const file = importGraphFile.mock.calls[0]![0] as { name: string; datasetName: string };
    expect(file.name).toBe("a-b-c-d-e-f-g-h-i-j.vault.json");
    expect(file.datasetName).toBe('Vault · a/b\\c:d*e?f"g<h>i|j');
  });

  it("gives a vault with no usable name a file name all the same", async () => {
    await importVaultBundle(bundle(""));
    expect((importGraphFile.mock.calls[0]![0] as { name: string }).name).toBe("vault.vault.json");
  });

  it("re-reads in place when the remembered folder is the folder picked", async () => {
    datasets = [vaultDataset("ds-9")];
    recallVault.mockImplementation(async (id) => (id === "ds-9" ? handleThat(true) : null));
    const id = await importVaultBundle(bundle("Second Brain"), picked);
    expect(id).toBe("ds-9");
    expect(importGraphFile).not.toHaveBeenCalled();
    expect(rereadImportedDataset).toHaveBeenCalledWith("ds-9", {
      replaceFiles: [expect.objectContaining({ name: "Second Brain.vault.json" })],
    });
    expect(revealDatasets).toHaveBeenCalledWith(["ds-9"]);
  });

  it("puts a Dataset back in the Scene when the same folder is picked after it was removed from it (093), and only then", async () => {
    datasets = [vaultDataset("ds-9")];
    recallVault.mockImplementation(async (id) => (id === "ds-9" ? handleThat(true) : null));
    await importVaultBundle(bundle("Second Brain"), picked);
    expect(openImportedSource).toHaveBeenCalledWith(expect.objectContaining({ sourceId: "ds-9" }), false);

    openImportedSource.mockClear();
    useSceneDataSourceStore.getState().attachSource("ds-9", "Vault · Second Brain", "imported");
    await importVaultBundle(bundle("Second Brain"), picked);
    expect(openImportedSource).not.toHaveBeenCalled();
    useSceneDataSourceStore.getState().clearAll();
  });

  it("imports a new Dataset for a same-named vault in a different folder, leaving the first alone", async () => {
    datasets = [vaultDataset("ds-9")];
    recallVault.mockResolvedValue(handleThat(false));
    const id = await importVaultBundle(bundle("Second Brain"), picked);
    expect(id).toBe("ds-1");
    expect(rereadImportedDataset).not.toHaveBeenCalled();
    expect(importGraphFile).toHaveBeenCalledTimes(1);
  });

  it("imports a new Dataset when there is no handle, even for a same-named vault", async () => {
    datasets = [vaultDataset("ds-9")];
    recallVault.mockResolvedValue(handleThat(true));
    const id = await importVaultBundle(bundle("Second Brain"));
    expect(id).toBe("ds-1");
    expect(rereadImportedDataset).not.toHaveBeenCalled();
    expect(recallVault).not.toHaveBeenCalled();
  });

  it("imports a new Dataset when nothing is remembered for the existing one", async () => {
    datasets = [vaultDataset("ds-9")];
    recallVault.mockResolvedValue(null);
    expect(await importVaultBundle(bundle("Second Brain"), picked)).toBe("ds-1");
    expect(rereadImportedDataset).not.toHaveBeenCalled();
  });

  it("imports a new Dataset when comparing the folders rejects or throws", async () => {
    datasets = [vaultDataset("ds-9")];
    recallVault.mockResolvedValue(handleThat("rejects"));
    expect(await importVaultBundle(bundle("Second Brain"), picked)).toBe("ds-1");
    recallVault.mockResolvedValue(handleThat("throws"));
    expect(await importVaultBundle(bundle("Second Brain"), picked)).toBe("ds-1");
    expect(rereadImportedDataset).not.toHaveBeenCalled();
  });

  it("imports a new Dataset when recalling the folder itself rejects", async () => {
    datasets = [vaultDataset("ds-9")];
    recallVault.mockRejectedValue(new Error("IndexedDB is gone"));
    expect(await importVaultBundle(bundle("Second Brain"), picked)).toBe("ds-1");
  });

  it("re-reads the second Dataset when only the second is the same folder", async () => {
    datasets = [vaultDataset("ds-8"), vaultDataset("ds-9")];
    recallVault.mockImplementation(async (id) => handleThat(id === "ds-9"));
    expect(await importVaultBundle(bundle("Second Brain"), picked)).toBe("ds-9");
    expect(rereadImportedDataset).toHaveBeenCalledWith("ds-9", expect.anything());
    expect(importGraphFile).not.toHaveBeenCalled();
  });

  it("reveals no Panel for a new or an existing Dataset with { reveal: false }", async () => {
    expect(await importVaultBundle(bundle("Second Brain"), undefined, { reveal: false })).toBe("ds-1");
    datasets = [vaultDataset("ds-9")];
    recallVault.mockResolvedValue(handleThat(true));
    expect(await importVaultBundle(bundle("Second Brain"), picked, { reveal: false })).toBe("ds-9");
    expect(onImported).not.toHaveBeenCalled();
    expect(revealDatasets).not.toHaveBeenCalled();
  });

  it("does not ask about Datasets read with something else", async () => {
    datasets = [{ id: "ds-8", readWith: { id: "graphify" }, files: [] }];
    await importVaultBundle(bundle("V"), picked);
    expect(recallVault).not.toHaveBeenCalled();
  });

  it("knows a vault Dataset by its ready mapping, never by code connector", () => {
    datasets = [
      { id: "ds-9", readWith: { id: "obsidian" }, files: [] },
      { id: "ds-8", readWith: { id: "graphify" }, files: [] },
      { id: "ds-7", files: [] },
    ];
    expect(isObsidianDataset("ds-9")).toBe(true);
    expect(isObsidianDataset("ds-8")).toBe(false);
    expect(isObsidianDataset("ds-7")).toBe(false);
  });

  it("reads the bundle back, and nothing for a Dataset that holds no vault", () => {
    datasets = [vaultDataset("ds-9"), { id: "ds-6", readWith: { id: "obsidian" }, files: [{ name: "x.json", json: { nope: 1 } }] }];
    expect(readVaultBundle("ds-9")).toEqual(bundle("Second Brain"));
    expect(readVaultBundle("ds-6")).toBeUndefined();
    expect(readVaultBundle("ds-missing")).toBeUndefined();
  });

  it("throws with the read's message when a re-read fails", async () => {
    rereadImportedDataset.mockResolvedValueOnce({ ok: false, message: "This file does not have the shape Obsidian reads." });
    await expect(replaceVaultBundle("ds-9", bundle("V"))).rejects.toThrow("shape Obsidian reads");
  });
});
