import { readFileSync } from "node:fs";

import { OBSIDIAN_READY_MAPPING, readVault, type VaultEntry } from "@semantra/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { error: vi.fn(), message: vi.fn(), success: vi.fn() }),
}));

import { closeOpenedFilesWithTheirFolder, replaceVaultBundle } from "./obsidianDataset";
import { openFileNode } from "./openFileNode";
import { keepFileSources } from "./vaultFileSources";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import { useGraphStore } from "@/entities/brain/store";
import { attachSourceCommand } from "@/entities/query/command/attachSourceCommand";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { importedConnector } from "@/entities/query/lib/importedConnector";
import { openedFileOf, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { registerFileOpener } from "@/entities/query/lib/importedConnector/fileNodes";
import { importedSceneId, type ImportedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import { planFor, proposalForPlan, remoteHostForSource } from "@/entities/query/lib/remoteHost";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { importGraphFile } from "@/features/datasets/model/importGraph";
import { collapseNode, isNodeCollapsed } from "@/features/interaction/lib/collapseNode";
import { __resetQueryHistoryForTest, undo } from "@/features/interaction/state/queryHistoryStore";
import { evaluateTraversal } from "@/features/scene/derivation/evaluateTraversal";
import { runSceneRestore } from "@/features/scene/query-explorer/restoreScene";
import { queryClient } from "@/shared/api/queryClient";

const fixture = (url: string) => readFileSync(new URL(url, import.meta.url), "utf8");

const GRAPH_PATH = "data/graph.json";
const TEXTS: Record<string, string> = {
  [GRAPH_PATH]: fixture("../../../public/samples/obsidian-library-linker.graph.json"),
};

const bundleOf = (paths: readonly string[]) => {
  const entries: VaultEntry[] = paths.map((path) => ({ path, size: TEXTS[path]!.length, modified: 1 }));
  return readVault("project", [], entries);
};

/** The folder, dropped: a vault Dataset in the Scene, its files kept as the drop gave them. */
const dropFolder = async (): Promise<ImportedDatasetId> => {
  const imported = await importGraphFile(
    { name: "project.vault.json", text: JSON.stringify(bundleOf(Object.keys(TEXTS))), datasetName: "Vault · project" },
    { readWith: OBSIDIAN_READY_MAPPING.id },
  );
  const datasetId = imported.sourceId as ImportedDatasetId;
  keepFileSources(
    datasetId,
    new Map(Object.keys(TEXTS).map((path) => [path, new File([TEXTS[path]!], path.slice(path.lastIndexOf("/") + 1))])),
  );
  return datasetId;
};

const inScene = (sourceId: string) => useSceneDataSourceStore.getState().attachedSources.has(sourceId);
const brain = () => useGraphStore.getState().brain.graph;
/** Lets the store subscription's closes run to their end. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

let stop: (() => void) | undefined;
beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  __resetQueryHistoryForTest();
  queryClient.clear();
  stop = closeOpenedFilesWithTheirFolder();
});
afterEach(() => stop?.());

describe("a file opened from a folder lives and leaves with it (065)", () => {
  it("leaves the Scene before its folder does, stays in the session, and leaves no orphan file node", async () => {
    const folder = await dropFolder();
    await openFileNode({ datasetId: folder, path: GRAPH_PATH });
    const opened = openedFileOf(folder, GRAPH_PATH)!;
    const fileNodeId = importedSceneId(folder, GRAPH_PATH);
    expect(brain().outEdges(fileNodeId).length).toBeGreaterThan(0);

    // Which sources leave the Scene, in order, and whether the folder's nodes were still there.
    const left: string[] = [];
    const unsubscribe = useSceneDataSourceStore.subscribe((state, previous) => {
      for (const id of previous.attachedSources.keys()) if (!state.attachedSources.has(id)) left.push(id);
    });
    await runQueryCommand({ family: "structural", kind: "detach", sourceId: folder });
    unsubscribe();

    expect(left).toEqual([opened.id, folder]);
    // A detach is undoable (093): the file stays in the session, and leaves it with the folder's Dataset.
    expect(useImportedDatasetStore.getState().datasets.get(opened.id)).toBe(opened);
    expect(brain().hasNode(fileNodeId)).toBe(false);
    expect(brain().order).toBe(0);
    importedConnector.fileImport.remove(folder);
    await settle();
    expect(useImportedDatasetStore.getState().datasets.has(opened.id)).toBe(false);
    expect(openedFileOf(folder, GRAPH_PATH)).toBeUndefined();
  });

  it("is one undo step to remove a folder with an opened file, and one Cmd-Z brings both back (093)", async () => {
    const folder = await dropFolder();
    await openFileNode({ datasetId: folder, path: GRAPH_PATH });
    const opened = openedFileOf(folder, GRAPH_PATH)!;
    const fileNodeId = importedSceneId(folder, GRAPH_PATH);
    const bridges = brain().outEdges(fileNodeId).length;
    // Wikidata stays attached, as the Scene keeps it: a Scene whose last source goes starts over, history and all.
    useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata");
    await settle();
    __resetQueryHistoryForTest();

    await runQueryCommand({ family: "structural", kind: "detach", sourceId: folder });
    await settle();
    expect(inScene(folder)).toBe(false);
    expect(inScene(opened.id)).toBe(false);
    expect(brain().order).toBe(0);

    await undo();
    await vi.waitFor(() => expect(brain().outEdges(fileNodeId)).toHaveLength(bridges));
    expect(inScene(folder)).toBe(true);
    expect(inScene(opened.id)).toBe(true);
    expect(useImportedDatasetStore.getState().datasets.get(opened.id)).toBe(opened);
  });

  it("closes when its folder's Dataset leaves the session", async () => {
    const folder = await dropFolder();
    await openFileNode({ datasetId: folder, path: GRAPH_PATH });
    const opened = openedFileOf(folder, GRAPH_PATH)!;

    importedConnector.fileImport.remove(folder);
    await settle();

    expect(inScene(opened.id)).toBe(false);
    expect(useImportedDatasetStore.getState().datasets.has(opened.id)).toBe(false);
  });

  it("offers Expand again once it left the Scene on its own, and Expand brings it back without reading the file", async () => {
    const folder = await dropFolder();
    await openFileNode({ datasetId: folder, path: GRAPH_PATH });
    const opened = openedFileOf(folder, GRAPH_PATH)!;
    const fileNodeId = importedSceneId(folder, GRAPH_PATH);
    const bridges = brain().outEdges(fileNodeId).length;
    const fileNode = () => ({ ...brain().getNodeAttributes(fileNodeId), id: fileNodeId }) as BrainNodeAttributes;
    expect(importedConnector.nodeExpand.isExpanded(fileNode())).toBe(true);

    await runQueryCommand({ family: "structural", kind: "detach", sourceId: opened.id });
    expect(inScene(folder)).toBe(true);
    expect(brain().outEdges(fileNodeId)).toHaveLength(0);
    expect(importedConnector.nodeExpand.isExpanded(fileNode())).toBe(false);

    const open = vi.fn(async () => undefined);
    const unregister = registerFileOpener(open);
    try {
      importedConnector.nodeExpand.expand({ nodeId: fileNodeId, sourceId: folder });
      await vi.waitFor(() => expect(brain().outEdges(fileNodeId)).toHaveLength(bridges));
    } finally {
      unregister();
    }
    expect(open).not.toHaveBeenCalled();
    expect(inScene(opened.id)).toBe(true);
    expect(useImportedDatasetStore.getState().datasets.get(opened.id)).toBe(opened);
    expect(importedConnector.nodeExpand.isExpanded(fileNode())).toBe(true);
  });

  it("on a Continue whose folder must run again, an opened file kept to respawn waits for it, so its bridges land", async () => {
    const folder = await dropFolder();
    await openFileNode({ datasetId: folder, path: GRAPH_PATH });
    const opened = openedFileOf(folder, GRAPH_PATH)!;
    const fileNodeId = importedSceneId(folder, GRAPH_PATH);
    const bridges = brain().outEdges(fileNodeId).length;
    expect(bridges).toBeGreaterThan(0);
    const loadOf = (sourceId: string) =>
      useNamedQueryStore
        .getState()
        .queries.find(
          (query) =>
            query.producer.kind === "remote" &&
            query.producer.plan.sourceId === sourceId &&
            query.producer.plan.operation.kind === "load",
        )!;

    // The Scene closes (its X keeps your work): the graph empties, every Query and its status stay.
    useGraphStore.getState().resetScene();
    // The folder's load kept no payload to respawn from; the opened file's did.
    const named = useNamedQueryStore.getState();
    const folderLoad = loadOf(folder);
    named.setStatus(folderLoad.handle, { ...named.status[folderLoad.handle]!, materializations: undefined });
    expect(useNamedQueryStore.getState().status[loadOf(opened.id).handle]?.materializations?.length).toBeGreaterThan(0);

    await runSceneRestore();
    expect(brain().hasNode(fileNodeId)).toBe(true);
    expect(brain().outEdges(fileNodeId)).toHaveLength(bridges);
  });
});

describe("an opened file's fold leaves with it (067)", () => {
  const fileNode = (fileNodeId: string) => ({ ...brain().getNodeAttributes(fileNodeId), id: fileNodeId }) as BrainNodeAttributes;
  /** The Queries a fold of the node made, whatever their state. */
  const foldQueriesOf = (fileNodeId: string) =>
    useNamedQueryStore.getState().queries.filter((query) => query.id.startsWith("collapse-") && query.id.endsWith(`:${fileNodeId}`));
  const hiddenNow = () => evaluateTraversal(useGraphStore.getState().brain, useNamedQueryStore.getState().queries).hiddenNodeIds;
  /** The folder back in the Scene, as Expand brings back a Dataset still in the session. */
  const attachAgain = async (datasetId: string) => {
    const dataset = useImportedDatasetStore.getState().datasets.get(datasetId)!;
    const binding = { sourceId: dataset.id, sourceName: dataset.name, connectorId: importedConnector.id };
    await runQueryCommand(attachSourceCommand(binding));
    const host = remoteHostForSource(binding, "load")!;
    await runQueryCommand({ family: "remote", proposal: proposalForPlan(planFor(host, { kind: "load" }), "Load") }, { sourceId: dataset.id });
  };

  it("keeps the fold while the folder is only out of the Scene, and drops its hide when the folder leaves the session, so the file opened again after it comes back is shown", async () => {
    const folder = await dropFolder();
    await openFileNode({ datasetId: folder, path: GRAPH_PATH });
    const fileNodeId = importedSceneId(folder, GRAPH_PATH);
    const fold = importedConnector.nodeExpand.foldOf(fileNode(fileNodeId))!;
    collapseNode(useGraphStore.getState().brain, fileNodeId, fold);
    expect(fold.nodeIds.every((id) => hiddenNow().has(id))).toBe(true);
    expect(foldQueriesOf(fileNodeId).length).toBeGreaterThan(0);

    // The folder leaves the Scene only (093): the opened file is still in the session, and so is its fold.
    await runQueryCommand({ family: "structural", kind: "detach", sourceId: folder });
    await settle();
    expect(foldQueriesOf(fileNodeId).length).toBeGreaterThan(0);

    // It leaves the session with the folder's Dataset, and the fold goes with the opened file.
    const dataset = useImportedDatasetStore.getState().datasets.get(folder)!;
    importedConnector.fileImport.remove(folder);
    await settle();
    expect(foldQueriesOf(fileNodeId)).toEqual([]);

    // The folder comes back, and Expand opens the same file (the same id) again.
    useImportedDatasetStore.getState().add(dataset);
    await attachAgain(folder);
    expect(brain().hasNode(fileNodeId)).toBe(true);
    expect(isNodeCollapsed(useGraphStore.getState().brain, fileNodeId)).toBe(false);
    await openFileNode({ datasetId: folder, path: GRAPH_PATH });
    const reopened = importedConnector.nodeExpand.foldOf(fileNode(fileNodeId))!;
    expect(reopened.nodeIds).toEqual(fold.nodeIds);
    expect(reopened.nodeIds.every((id) => brain().hasNode(id))).toBe(true);
    expect(reopened.nodeIds.some((id) => hiddenNow().has(id))).toBe(false);
  });

  it("drops the fold's hide and its marks when the opened file leaves the session with its folder still in the Scene", async () => {
    const folder = await dropFolder();
    await openFileNode({ datasetId: folder, path: GRAPH_PATH });
    const opened = openedFileOf(folder, GRAPH_PATH)!;
    const fileNodeId = importedSceneId(folder, GRAPH_PATH);
    collapseNode(useGraphStore.getState().brain, fileNodeId, importedConnector.nodeExpand.foldOf(fileNode(fileNodeId))!);

    await runQueryCommand({ family: "structural", kind: "detach", sourceId: opened.id });
    importedConnector.fileImport.remove(opened.id);
    await settle();

    expect(foldQueriesOf(fileNodeId)).toEqual([]);
    expect(brain().hasNode(fileNodeId)).toBe(true);
    expect(isNodeCollapsed(useGraphStore.getState().brain, fileNodeId)).toBe(false);
  });
});
