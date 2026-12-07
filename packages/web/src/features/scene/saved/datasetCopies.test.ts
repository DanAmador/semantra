import { readFileSync } from "node:fs";

import { OBSIDIAN_READY_MAPPING, readVault } from "@semantra/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it } from "vitest";

import { importedDatasetsInScene, restoreDatasetCopies, storeDatasetCopies } from "./datasetCopies";

import { useGraphStore } from "@/entities/brain/store";
// Registers the static connectors, as `main.tsx` does at boot.
import "@/entities/query/lib/connectors";
import { importedConnector } from "@/entities/query/lib/importedConnector";
import type { ImportedDataset } from "@/entities/query/lib/importedConnector/datasetGraph";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { importedSceneId, type ImportedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { asDroppedFile, bikeLiaison, bikeMetadata } from "@/features/datasets/model/__fixtures__/toyBike";
import { importGraphFile, importOpenedFile } from "@/features/datasets/model/importGraph";
import { SHARED_FILES_BUCKET, WORKSPACE_FILES_BUCKET } from "@/features/saved-workspaces/datasetFileStorage";
import { runSceneRestore } from "@/features/scene/query-explorer/restoreScene";
import { queryClient } from "@/shared/api/queryClient";

/** A Storage bucket in memory: an upload of a path already there answers 409, as Supabase does. */
const memoryStorage = () => {
  const objects = new Map<string, Blob>();
  let uploads = 0;
  const client = {
    storage: {
      from: () => ({
        upload: async (path: string, body: Blob) => {
          uploads += 1;
          // As the buckets' allowed_mime_types does: storage-js types the upload by `body.type`.
          if (body.type !== "application/gzip") return { error: { statusCode: "415", message: "mime type not supported" } };
          if (objects.has(path)) return { error: { statusCode: "409", message: "The resource already exists" } };
          objects.set(path, body);
          return { error: null };
        },
      }),
    },
  } as unknown as SupabaseClient;
  const readText = (path: string) =>
    new Response(objects.get(path)!.stream().pipeThrough(new DecompressionStream("gzip"))).text();
  return { client, objects, readText, uploads: () => uploads };
};

/** The toy bike's liaison graph and metadata, read together into one Dataset and attached. */
const importBike = () => {
  const descriptor = importedConnector.fileImport.importTogether!([
    asDroppedFile(bikeLiaison()),
    asDroppedFile(bikeMetadata()),
  ])!;
  useSceneDataSourceStore.getState().attachSource(descriptor.sourceId, descriptor.sourceName, importedConnector.id);
  return descriptor;
};

/** Another browser: nothing of this session's Scene, Queries or Datasets. */
const freshSession = () => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
};

afterEach(freshSession);

describe("datasetCopies", () => {
  it("stores an imported Dataset's files and reads it back under its own id, as it was read", async () => {
    const { sourceId } = importBike();
    const original = getImportedDataset(sourceId)!;
    const storage = memoryStorage();

    const stored = await storeDatasetCopies(storage.client, "workspace-files", "u1");
    expect(stored).toHaveLength(1);
    expect(stored[0]!.id).toBe(sourceId);
    expect(stored[0]!.files.map((file) => file.name)).toEqual(original.files.map((file) => file.name));
    expect(stored[0]!.files.every((file) => file.path.startsWith(`u1/${sourceId}/`))).toBe(true);

    // Another browser: nothing of the Dataset in this session.
    useImportedDatasetStore.getState().clear();
    await restoreDatasetCopies(stored, storage.readText);

    const back = getImportedDataset(sourceId)!;
    expect(back.name).toBe(original.name);
    expect(back.stats).toEqual(original.stats);
    expect(back.fileMapping).toEqual(original.fileMapping);
    expect(back.files.map((file) => file.json)).toEqual(original.files.map((file) => file.json));
  });

  it("stores the same files once: a second Save lands on the same paths", async () => {
    importBike();
    const storage = memoryStorage();
    const first = await storeDatasetCopies(storage.client, "workspace-files", "u1");
    const second = await storeDatasetCopies(storage.client, "workspace-files", "u1");
    expect(second).toEqual(first);
    expect(storage.objects.size).toBe(2);
  });

  it("carries only the imported Datasets attached to the Scene", () => {
    expect(importedDatasetsInScene()).toEqual([]);
    const { sourceId } = importBike();
    expect(importedDatasetsInScene().map((dataset) => dataset.id)).toEqual([sourceId]);
  });

  it("leaves a Dataset that can't be read back missing, without throwing", async () => {
    await expect(
      restoreDatasetCopies(
        [{ id: "imported-gone-1", name: "Gone", fileMapping: {} as never, readWith: null, files: [{ name: "a.json", path: "x" }] }],
        async () => {
          throw new Error("404");
        },
      ),
    ).resolves.toBeUndefined();
    expect(getImportedDataset("imported-gone-1")).toBeUndefined();
  });

  it("leaves a vault's note vectors out of a share link's copy, and keeps them in a private Save (plugin spec §13)", async () => {
    const bundle = { vault: { name: "V", format: "vault", notes: 0 }, nodes: [], links: [], embedding: { model: "m", vectors: { a: "AA" } } };
    const vault = {
      id: "imported-vault-1",
      name: "Vault · V",
      fileMapping: {},
      readWith: null,
      files: [{ name: "V.vault.json", json: bundle }],
    } as unknown as ImportedDataset;
    const storage = memoryStorage();

    const [shared] = await storeDatasetCopies(storage.client, SHARED_FILES_BUCKET, "u1", [vault]);
    expect(JSON.parse(await storage.readText(shared!.files[0]!.path))).toEqual({
      vault: { name: "V", format: "vault", notes: 0 },
      nodes: [],
      links: [],
    });

    const [saved] = await storeDatasetCopies(storage.client, WORKSPACE_FILES_BUCKET, "u1", [vault]);
    expect(JSON.parse(await storage.readText(saved!.files[0]!.path))).toEqual(bundle);
  });

  /** A folder with an opened file in the Scene, saved: what the restore tests read back. */
  const saveFolderAndOpenedFile = async () => {
    const graphText = readFileSync(new URL("../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url), "utf8");
    const path = "data/graph.json";
    const bundle = readVault("project", [], [{ path, size: graphText.length, modified: 1 }]);
    const folder = await importGraphFile(
      { name: "project.vault.json", text: JSON.stringify(bundle), datasetName: "Vault · project" },
      { readWith: OBSIDIAN_READY_MAPPING.id },
    );
    const opened = await importOpenedFile([{ name: "graph.json", text: graphText }], {
      datasetId: folder.sourceId as ImportedDatasetId,
      path,
    });
    const original = getImportedDataset(opened.sourceId)!;
    const fileNodeId = importedSceneId(folder.sourceId as ImportedDatasetId, path);
    const bridges = original.payload.links.filter((link) => link.source === fileNodeId).length;
    expect(bridges).toBeGreaterThan(0);
    const storage = memoryStorage();
    const stored = await storeDatasetCopies(storage.client, WORKSPACE_FILES_BUCKET, "u1");
    return { folder, opened, original, fileNodeId, bridges, storage, stored };
  };

  /** The Workspace as a hydrate leaves it, its Datasets and their load Queries in `order`, then its restore. */
  const restoreWorkspace = async (order: readonly { sourceId: string; sourceName: string }[]) => {
    for (const { sourceId, sourceName } of order) {
      useSceneDataSourceStore.getState().attachSource(sourceId, sourceName, importedConnector.id);
      useNamedQueryStore.getState().upsert({
        id: `load-${sourceId}`,
        handle: `load-${sourceId}`,
        producer: {
          kind: "remote",
          plan: { kind: "remote", connectorId: importedConnector.id, sourceId, sourceName, operation: { kind: "load" } },
        },
      });
    }
    await runSceneRestore({ force: true });
  };

  it("keeps an opened file's tie to its folder's file node, so its bridges come back with the Workspace (065)", async () => {
    const { folder, opened, original, fileNodeId, bridges, storage, stored } = await saveFolderAndOpenedFile();
    expect(stored.find((entry) => entry.id === opened.sourceId)?.openedFrom).toEqual(original.openedFrom);
    expect(stored.find((entry) => entry.id === folder.sourceId)?.openedFrom).toBeUndefined();

    freshSession();
    await restoreDatasetCopies(stored, storage.readText);
    const back = getImportedDataset(opened.sourceId)!;
    expect(back.openedFrom).toEqual(original.openedFrom);
    expect(back.payload.links.filter((link) => link.source === fileNodeId)).toHaveLength(bridges);

    await restoreWorkspace([folder, opened]);
    expect(useGraphStore.getState().brain.graph.outEdges(fileNodeId)).toHaveLength(bridges);
  });

  it("brings an opened file's bridges back even when the Workspace lists it before its folder", async () => {
    const { folder, opened, fileNodeId, bridges, storage, stored } = await saveFolderAndOpenedFile();
    freshSession();
    await restoreDatasetCopies([...stored].reverse(), storage.readText);

    await restoreWorkspace([opened, folder]);
    expect(useGraphStore.getState().brain.graph.hasNode(fileNodeId)).toBe(true);
    expect(useGraphStore.getState().brain.graph.outEdges(fileNodeId)).toHaveLength(bridges);
  });
});
