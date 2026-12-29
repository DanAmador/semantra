import { readFileSync } from "node:fs";

import { OBSIDIAN_READY_MAPPING, readVault, type VaultEntry } from "@semantra/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({ error: vi.fn(), message: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
/** The folder remembered for Refresh, per Dataset (IndexedDB); none unless a test remembers one. */
const remembered = vi.hoisted(() => ({ recallVault: vi.fn(), readVaultFiles: vi.fn() }));
vi.mock("./vaultDirectory", async (actual) => ({ ...(await actual<typeof import("./vaultDirectory")>()), ...remembered }));

import { OBSIDIAN_COPY } from "./obsidianCopy";
import { haveVaultTexts, openFileNode } from "./openFileNode";
import type { FileSource } from "./vaultDirectory";
import { forgetFileSources, keepFileSources } from "./vaultFileSources";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { importedConnector } from "@/entities/query/lib/importedConnector";
import { openedFileOf, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { importedSceneId, type ImportedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { importGraphFile } from "@/features/datasets/model/importGraph";
import { queryClient } from "@/shared/api/queryClient";
import { IMPORTS_SOURCE_ID, useLocalJobStore, type LocalJob } from "@/shared/jobs/useLocalJobStore";

const fixture = (url: string) => readFileSync(new URL(url, import.meta.url), "utf8");
const GRAPHIFY_TEXT = fixture("../../../public/samples/obsidian-library-linker.graph.json");

const GRAPH_PATH = "graphify-out/graph.json";
const PACKAGE_PATH = "package.json";
const PACKAGE_TEXT = JSON.stringify({ name: "project", version: "1.0.0", scripts: { test: "vitest" } });

const TEXTS: Record<string, string> = {
  [GRAPH_PATH]: GRAPHIFY_TEXT,
  [PACKAGE_PATH]: PACKAGE_TEXT,
};

const fileOf = (path: string) => new File([TEXTS[path]!], path.slice(path.lastIndexOf("/") + 1));

/** The folder, dropped: a vault Dataset in the Scene, its files kept as the drop gave them. */
const dropFolder = async (sources: (path: string) => FileSource | undefined = fileOf): Promise<ImportedDatasetId> => {
  const entries: VaultEntry[] = Object.keys(TEXTS).map((path) => ({ path, size: TEXTS[path]!.length, modified: 1 }));
  const bundle = readVault("project", [], entries);
  const imported = await importGraphFile(
    { name: "project.vault.json", text: JSON.stringify(bundle), datasetName: "Vault · project" },
    { readWith: OBSIDIAN_READY_MAPPING.id },
  );
  const datasetId = imported.sourceId as ImportedDatasetId;
  const kept = new Map<string, FileSource>();
  for (const path of Object.keys(TEXTS)) {
    const source = sources(path);
    if (source) kept.set(path, source);
  }
  keepFileSources(datasetId, kept);
  return datasetId;
};

/** The last Expand's job: every Expand runs as an app-level import (070), and says how it went there. */
const lastImportJob = (): LocalJob | undefined =>
  Object.values(useLocalJobStore.getState().jobs).filter((job) => job.type === "import").at(-1);

const linksFrom = (nodeId: string): number => useGraphStore.getState().brain.graph.outEdges(nodeId).length;

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
  useLocalJobStore.getState().clearAll();
  vi.clearAllMocks();
  remembered.recallVault.mockResolvedValue(null);
});

/** A permission as a handle reports it: granted already, or asked for and then given or refused. */
const permissionOf = (state: "granted" | "prompt", answer: "granted" | "denied" = "granted") => ({
  queryPermission: vi.fn(async () => state),
  requestPermission: vi.fn(async () => answer),
});

/** A folder handle as a reload recalls it from IndexedDB: TEXTS's paths, below it by name. */
const folderHandleOf = (paths: readonly string[], prefix = "", permission = permissionOf("granted")): FileSystemDirectoryHandle =>
  ({
    kind: "directory",
    name: prefix.split("/").at(-1) || "project",
    ...permission,
    getDirectoryHandle: vi.fn(async (name: string) => {
      const below = `${prefix}${name}/`;
      if (!paths.some((path) => path.startsWith(below))) throw new DOMException("not found", "NotFoundError");
      return folderHandleOf(paths, below);
    }),
    getFileHandle: vi.fn(async (name: string) => {
      const path = `${prefix}${name}`;
      if (!paths.includes(path)) throw new DOMException("not found", "NotFoundError");
      return { kind: "file", name, getFile: async () => fileOf(path), ...permissionOf("granted") };
    }),
  }) as unknown as FileSystemDirectoryHandle;

describe("haveVaultTexts", () => {
  const note = { path: "why.md", text: "The queue stalled because the lease ran out.", size: 44, modified: 1 };
  const importNote = async (path: string) => {
    const files = [{ ...note, path }];
    const imported = await importGraphFile(
      { name: "project.vault.json", text: JSON.stringify(readVault("project", files)), datasetName: "Vault · project" },
      { readWith: OBSIDIAN_READY_MAPPING.id },
    );
    remembered.readVaultFiles.mockResolvedValue({ files, entries: [], unreadable: [], cut: false, ignored: 0 });
    return { datasetId: imported.sourceId, found: () => importedConnector.rankSource!(imported.sourceId)!.search!("why did the lease run out", 5) };
  };

  it("after a reload, reads the remembered folder once, so a note is found by what it says", async () => {
    const { datasetId, found } = await importNote("a/one.md");
    expect(found()).toEqual([]);
    remembered.recallVault.mockResolvedValue(folderHandleOf([]));
    await haveVaultTexts(datasetId);
    await haveVaultTexts(datasetId);
    expect(found()).toHaveLength(1);
    expect(remembered.readVaultFiles).toHaveBeenCalledTimes(1);
  });

  it("searches by name when the person does not allow the folder", async () => {
    const { datasetId } = await importNote("b/lease.md");
    remembered.recallVault.mockResolvedValue(folderHandleOf([], "", permissionOf("prompt", "denied")));
    await haveVaultTexts(datasetId);
    expect(remembered.readVaultFiles).not.toHaveBeenCalled();
  });
});

describe("openFileNode", () => {
  it("reads the file the drop kept and opens it as its own Dataset under its file node", async () => {
    const folder = await dropFolder();
    const fileNodeId = importedSceneId(folder, GRAPH_PATH);
    expect(linksFrom(fileNodeId)).toBe(0);

    await openFileNode({ datasetId: folder, path: GRAPH_PATH });

    const opened = openedFileOf(folder, GRAPH_PATH);
    expect(opened).toBeDefined();
    expect(opened!.openedFrom).toEqual({ datasetId: folder, path: GRAPH_PATH });
    expect(opened!.files.map((file) => file.name)).toEqual(["graph.json"]);
    // Its bridges reached the brain: the file node contains the graph's roots.
    const bridges = opened!.payload.links.filter((link) => link.source === fileNodeId).length;
    expect(bridges).toBeGreaterThan(0);
    expect(linksFrom(fileNodeId)).toBe(bridges);
    expect(useSceneDataSourceStore.getState().attachedSources.has(opened!.id)).toBe(true);
    expect(lastImportJob()).toMatchObject({
      label: "graph.json",
      status: "succeeded",
      scope: { kind: "source", sourceId: IMPORTS_SOURCE_ID },
      result: { datasetsCount: 1, nodesCount: opened!.payload.nodes.length },
    });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("runs as an import job from the click, before the file is read", async () => {
    const folder = await dropFolder();
    const opening = openFileNode({ datasetId: folder, path: GRAPH_PATH });
    expect(lastImportJob()).toMatchObject({ type: "import", label: "graph.json", status: "running" });
    await opening;
    expect(lastImportJob()?.status).toBe("succeeded");
  });

  it("leaves nothing of a file it read but could not load, so its node still offers Expand", async () => {
    const folder = await dropFolder();
    const datasetsBefore = [...useImportedDatasetStore.getState().datasets.keys()];
    const sourcesBefore = [...useSceneDataSourceStore.getState().attachedSources.keys()];
    const refuse = vi.spyOn(importedConnector, "supportsRemoteOperation").mockReturnValue(false);
    try {
      await openFileNode({ datasetId: folder, path: GRAPH_PATH });
    } finally {
      refuse.mockRestore();
    }
    expect(lastImportJob()).toMatchObject({ label: "graph.json", status: "failed" });
    expect(lastImportJob()?.error?.message).toBeTruthy();
    expect(openedFileOf(folder, GRAPH_PATH)).toBeUndefined();
    expect([...useImportedDatasetStore.getState().datasets.keys()]).toEqual(datasetsBefore);
    expect([...useSceneDataSourceStore.getState().attachedSources.keys()]).toEqual(sourcesBefore);
    expect(linksFrom(importedSceneId(folder, GRAPH_PATH))).toBe(0);
  });

  it("reads through a kept handle once reading is allowed", async () => {
    const handleOf = (path: string) =>
      ({
        kind: "file",
        name: path,
        getFile: vi.fn(async () => fileOf(path)),
        queryPermission: vi.fn(async () => "granted"),
        requestPermission: vi.fn(async () => "granted"),
      }) as unknown as FileSystemFileHandle;
    const folder = await dropFolder(handleOf);
    await openFileNode({ datasetId: folder, path: GRAPH_PATH });
    expect(openedFileOf(folder, GRAPH_PATH)).toBeDefined();
  });

  it("asks for reading to be allowed, and opens nothing while it is not", async () => {
    const getFile = vi.fn(async () => fileOf(GRAPH_PATH));
    const handle = {
      kind: "file",
      name: "graph.json",
      getFile,
      queryPermission: vi.fn(async () => "prompt"),
      requestPermission: vi.fn(async () => "denied"),
    } as unknown as FileSystemFileHandle;
    const folder = await dropFolder((path) => (path === GRAPH_PATH ? handle : fileOf(path)));
    await openFileNode({ datasetId: folder, path: GRAPH_PATH });
    expect(getFile).not.toHaveBeenCalled();
    expect(openedFileOf(folder, GRAPH_PATH)).toBeUndefined();
    expect(lastImportJob()).toMatchObject({
      status: "failed",
      error: { message: "Allow reading the folder to open graph.json. Choose Expand again to be asked." },
    });
  });

  it("says to drop or pick the folder again when this session no longer has the file and no folder is remembered", async () => {
    const folder = await dropFolder();
    forgetFileSources(folder);
    await openFileNode({ datasetId: folder, path: GRAPH_PATH });
    expect(remembered.recallVault).toHaveBeenCalledWith(folder);
    expect(lastImportJob()).toMatchObject({ status: "failed", error: { message: "Drop or pick the folder again to read this file." } });
    expect(OBSIDIAN_COPY.openNoSource).toBe("Drop or pick the folder again to read this file.");
    expect(openedFileOf(folder, GRAPH_PATH)).toBeUndefined();
  });

  it("after a reload, asks for reading the remembered folder to be allowed, and opens nothing while it is not", async () => {
    const folder = await dropFolder();
    forgetFileSources(folder);
    const handle = folderHandleOf(Object.keys(TEXTS), "", permissionOf("prompt", "denied"));
    remembered.recallVault.mockResolvedValue(handle);
    await openFileNode({ datasetId: folder, path: GRAPH_PATH });
    expect(handle.getDirectoryHandle).not.toHaveBeenCalled();
    expect(openedFileOf(folder, GRAPH_PATH)).toBeUndefined();
    expect(lastImportJob()).toMatchObject({
      status: "failed",
      error: { message: "Allow reading the folder to open graph.json. Choose Expand again to be asked." },
    });
  });

  it("after a reload, says to drop or pick the folder again when the remembered folder no longer holds the file", async () => {
    const folder = await dropFolder();
    forgetFileSources(folder);
    remembered.recallVault.mockResolvedValue(folderHandleOf([PACKAGE_PATH]));
    await openFileNode({ datasetId: folder, path: GRAPH_PATH });
    expect(lastImportJob()).toMatchObject({ status: "failed", error: { message: OBSIDIAN_COPY.openNoSource } });
    expect(openedFileOf(folder, GRAPH_PATH)).toBeUndefined();
  });

  it("leaves the file node as it was and says why when no mapping reads the file", async () => {
    const folder = await dropFolder();
    const fileNodeId = importedSceneId(folder, PACKAGE_PATH);
    const before = useImportedDatasetStore.getState().datasets.size;
    await openFileNode({ datasetId: folder, path: PACKAGE_PATH });
    expect(lastImportJob()).toMatchObject({ label: "package.json", status: "failed" });
    expect(lastImportJob()?.error?.message).toMatch(/^Couldn't import "package\.json"\. .+/);
    expect(useImportedDatasetStore.getState().datasets.size).toBe(before);
    expect(openedFileOf(folder, PACKAGE_PATH)).toBeUndefined();
    expect(linksFrom(fileNodeId)).toBe(0);
  });
});
