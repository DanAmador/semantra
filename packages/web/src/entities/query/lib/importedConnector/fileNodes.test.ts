import { readFileSync } from "node:fs";

import { readVault } from "@semantra/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const runQueryCommand = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/entities/query/command/runQueryCommand", () => ({ runQueryCommand }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), message: vi.fn(), success: vi.fn() } }));

import { importedConnector } from "../importedConnector";

import { openedFileOf, useImportedDatasetStore } from "./datasetStore";
import { registerFileOpener } from "./fileNodes";
import { importedSceneId, type ImportedDatasetId } from "./identity";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import { useGraphStore } from "@/entities/brain/store";
// Registers the static connectors, as `main.tsx` does at boot.
import "@/entities/query/lib/connectors";
import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { runNamedQuery } from "@/entities/query/lib/runNamedQuery";
import { LOAD_FROM_SOURCE } from "@/entities/query/model/connector";
import { all, derive, filter } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { queryClient } from "@/shared/api/queryClient";

const SAMPLE_NAME = "obsidian-library-linker.graph.json";
const SAMPLE_TEXT = readFileSync(
  new URL("../../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url),
  "utf8",
);
const GRAPH_PATH = "graphify-out/graph.json";

/** A folder of a Graphify graph and a picture, read as a vault: two `file` nodes in a folder. */
const importFolder = () => {
  const bundle = readVault("project", [], [
    { path: GRAPH_PATH, size: SAMPLE_TEXT.length, modified: 1 },
    { path: "graphify-out/graph.png", size: 10, modified: 1 },
  ]);
  return importedConnector.fileImport.importFile(
    { name: "project.vault.json", text: JSON.stringify(bundle) },
    { readWith: "obsidian" },
  );
};

/** The brain's attributes for a node of a Dataset, as ingest gives them. */
const brainNode = (datasetId: string, rawId: string): BrainNodeAttributes => {
  const node = useImportedDatasetStore.getState().datasets.get(datasetId)!.index.nodes.get(
    importedSceneId(datasetId as ImportedDatasetId, rawId),
  )!;
  return { ...node, id: String(node.id), active: true } as unknown as BrainNodeAttributes;
};

const openGraph = (folderId: string, extra: { with?: string[] } = {}) =>
  importedConnector.fileImport.importFile(
    { name: "graph.json", text: SAMPLE_TEXT },
    { openedFrom: { datasetId: folderId as ImportedDatasetId, path: GRAPH_PATH, ...extra } },
  );

let undo: (() => void) | undefined;
beforeEach(() => {
  useImportedDatasetStore.getState().clear();
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  queryClient.clear();
  useGraphStore.setState({ brain: createGraphologyBrain() });
  runQueryCommand.mockClear();
});
afterEach(() => {
  undo?.();
  undo = undefined;
});

describe("an opened file's Dataset", () => {
  it("is another Dataset than the same file dropped on its own", () => {
    const folder = importFolder();
    const dropped = importedConnector.fileImport.importFile({ name: SAMPLE_NAME, text: SAMPLE_TEXT });
    const opened = openGraph(folder.sourceId);
    expect(opened.sourceId).not.toBe(dropped.sourceId);
    expect(useImportedDatasetStore.getState().datasets.get(dropped.sourceId)!.openedFrom).toBeUndefined();
    expect(useImportedDatasetStore.getState().datasets.get(opened.sourceId)!.openedFrom).toEqual({
      datasetId: folder.sourceId,
      path: GRAPH_PATH,
    });
    // Opened again under the same file node, it is the same Dataset.
    expect(openGraph(folder.sourceId).sourceId).toBe(opened.sourceId);
  });

  it("is found by the folder's Dataset and the file's path, and by a file read with it", () => {
    const folder = importFolder();
    expect(openedFileOf(folder.sourceId, GRAPH_PATH)).toBeUndefined();
    const opened = openGraph(folder.sourceId, { with: ["graphify-out/graph.metadata.json"] });
    expect(openedFileOf(folder.sourceId, GRAPH_PATH)?.id).toBe(opened.sourceId);
    expect(openedFileOf(folder.sourceId, "graphify-out/graph.metadata.json")?.id).toBe(opened.sourceId);
    expect(openedFileOf(folder.sourceId, "graphify-out/graph.png")).toBeUndefined();
    expect(openedFileOf("imported-other-1", GRAPH_PATH)).toBeUndefined();
  });

  const load = (sourceId: string) =>
    importedConnector.executeRemoteQuery({
      kind: "remote",
      connectorId: importedConnector.id,
      sourceId,
      sourceName: "graph",
      operation: { kind: "load" },
    });

  it("loads every bridge: whether one lands is decided when it is spawned", async () => {
    const folder = importFolder();
    const opened = openGraph(folder.sourceId);
    const dataset = useImportedDatasetStore.getState().datasets.get(opened.sourceId)!;
    const fileNodeId = importedSceneId(folder.sourceId as ImportedDatasetId, GRAPH_PATH);
    const bridges = dataset.payload.links.filter((link) => link.source === fileNodeId);
    expect(bridges.length).toBeGreaterThan(0);

    const loaded = await load(opened.sourceId);
    expect(loaded.payload.links.filter((link) => link.source === fileNodeId)).toHaveLength(bridges.length);
    expect(loaded.payload.nodes).toHaveLength(dataset.index.nodes.size);
  });

  it("lands no bridge while its file node is not in the brain, from a fresh run, a cached one or a respawn", async () => {
    const folder = importFolder();
    const opened = openGraph(folder.sourceId);
    useSceneDataSourceStore.getState().attachSource(opened.sourceId, opened.sourceName, importedConnector.id);
    const dataset = useImportedDatasetStore.getState().datasets.get(opened.sourceId)!;
    const fileNodeId = importedSceneId(folder.sourceId as ImportedDatasetId, GRAPH_PATH);
    const bridges = dataset.payload.links.filter((link) => link.source === fileNodeId).length;
    const query: NamedQuery = {
      id: "q-opened",
      handle: "opened",
      producer: {
        kind: "remote",
        plan: { kind: "remote", connectorId: importedConnector.id, sourceId: opened.sourceId, sourceName: "graph", operation: { kind: "load" } },
      },
    };
    useNamedQueryStore.getState().upsert(query);
    const run = () => runNamedQuery(query, { brain: useGraphStore.getState().brain, sourceId: opened.sourceId });
    // What reaches ingest, run by run.
    const ingest = vi.spyOn(useGraphStore.getState(), "ingest");
    const bridgesIngested = () =>
      ingest.mock.calls.at(-1)![0].links.filter((link) => String(link.source) === fileNodeId).length;

    // The file node is in the brain: a fresh run lands every bridge.
    useGraphStore.getState().brain.mutate.addNode(fileNodeId, brainNode(folder.sourceId, GRAPH_PATH));
    await run();
    expect(bridgesIngested()).toBe(bridges);

    // The file node leaves (its folder left the Scene).
    useSceneDataSourceStore.getState().despawnSubgraph(opened.sourceId, query.id);
    useGraphStore.getState().removeNodes([fileNodeId]);

    // A run again within the query cache gets the payload the first run fetched, bridges and all.
    await run();
    expect(bridgesIngested()).toBe(0);
    expect(useGraphStore.getState().brain.graph.hasNode(fileNodeId)).toBe(false);

    // Respawned from the payload its status keeps.
    useSceneDataSourceStore.getState().despawnSubgraph(opened.sourceId, query.id);
    const [kept] = useNamedQueryStore.getState().status[query.handle]!.materializations!;
    expect(kept!.payload.links.filter((link) => String(link.source) === fileNodeId)).toHaveLength(bridges);
    await useSceneDataSourceStore.getState().spawnSubgraph(kept!.sourceId, query.id, kept!.payload);
    expect(bridgesIngested()).toBe(0);
    expect(useGraphStore.getState().brain.graph.hasNode(fileNodeId)).toBe(false);
    ingest.mockRestore();
  });

  it("keeps where it was opened from when it is read again in place", async () => {
    const { readImportedDatasetAgainOffThread } = await import("../importedConnector");
    const folder = importFolder();
    const openedId = openGraph(folder.sourceId).sourceId;
    const opened = useImportedDatasetStore.getState().datasets.get(openedId)!;
    const again = await readImportedDatasetAgainOffThread(opened, opened.files, opened.fileMapping);
    expect(again.openedFrom).toEqual(opened.openedFrom);
    expect(again.payload.links).toHaveLength(opened.payload.links.length);
  });
});

describe("Expand on a file node of a folder's Dataset", () => {
  it("offers Expand on a file an importer reads, until it is opened in the Scene", () => {
    const folder = importFolder();
    const node = brainNode(folder.sourceId, GRAPH_PATH);
    expect(importedConnector.nodeExpand.isExpanded(node)).toBe(false);
    expect(importedConnector.nodeExpand.labelFor(node)).toBe("Expand");
    const opened = openGraph(folder.sourceId);
    // Read into the session, but not in the Scene: still Expand.
    expect(importedConnector.nodeExpand.isExpanded(node)).toBe(false);
    useSceneDataSourceStore.getState().attachSource(opened.sourceId, opened.sourceName, importedConnector.id);
    expect(importedConnector.nodeExpand.isExpanded(node)).toBe(true);
    useSceneDataSourceStore.getState().detachSource(opened.sourceId);
    expect(importedConnector.nodeExpand.isExpanded(node)).toBe(false);
  });

  it("brings an opened file still in the session back into the Scene on Expand, without reading it again", async () => {
    const folder = importFolder();
    const opened = openGraph(folder.sourceId);
    const open = vi.fn(async () => undefined);
    undo = registerFileOpener(open);
    const node = brainNode(folder.sourceId, GRAPH_PATH);
    useGraphStore.getState().brain.mutate.addNode(node.id, node);

    importedConnector.nodeExpand.expand({ nodeId: node.id, sourceId: folder.sourceId });
    await vi.waitFor(() => expect(runQueryCommand).toHaveBeenCalledTimes(2));

    expect(open).not.toHaveBeenCalled();
    const commands = (runQueryCommand.mock.calls as unknown as [QueryCommand][]).map(([command]) => command);
    expect(commands[0]).toEqual({
      family: "structural",
      kind: "attach",
      sourceId: opened.sourceId,
      sourceName: opened.sourceName,
      connectorId: importedConnector.id,
    });
    expect(commands[1]).toMatchObject({
      family: "remote",
      proposal: { plan: { sourceId: opened.sourceId, operation: { kind: "load" } } },
    });
  });

  it("asks the registered opener to open the file, with the folder's Dataset and the path", () => {
    const folder = importFolder();
    const open = vi.fn(async () => undefined);
    undo = registerFileOpener(open);
    const node = brainNode(folder.sourceId, GRAPH_PATH);
    useGraphStore.getState().brain.mutate.addNode(node.id, node);
    importedConnector.nodeExpand.expand({ nodeId: node.id, sourceId: folder.sourceId });
    expect(open).toHaveBeenCalledWith({ datasetId: folder.sourceId, path: GRAPH_PATH });
    expect(runQueryCommand).not.toHaveBeenCalled();
  });

  it("never opens a file no importer reads: a picture keeps Load from source", () => {
    const folder = importFolder();
    const open = vi.fn(async () => undefined);
    undo = registerFileOpener(open);
    const node = brainNode(folder.sourceId, "graphify-out/graph.png");
    useGraphStore.getState().brain.mutate.addNode(node.id, node);
    expect(importedConnector.nodeExpand.labelFor(node)).toBe(LOAD_FROM_SOURCE);
    expect(importedConnector.nodeExpand.labelFor(node)).not.toBe("Expand");
    importedConnector.nodeExpand.expand({ nodeId: node.id, sourceId: folder.sourceId });
    expect(open).not.toHaveBeenCalled();
  });

  it("keeps Load from source on a node of a Dataset that is no folder's", () => {
    const dropped = importedConnector.fileImport.importFile({ name: SAMPLE_NAME, text: SAMPLE_TEXT });
    const dataset = useImportedDatasetStore.getState().datasets.get(dropped.sourceId)!;
    const [first] = dataset.index.nodes.values();
    const node = { ...first!, id: String(first!.id), active: true } as unknown as BrainNodeAttributes;
    expect(importedConnector.nodeExpand.labelFor(node)).toBe(LOAD_FROM_SOURCE);
  });

  it("stops asking an opener once it is taken back", () => {
    const folder = importFolder();
    const open = vi.fn(async () => undefined);
    registerFileOpener(open)();
    const node = brainNode(folder.sourceId, GRAPH_PATH);
    useGraphStore.getState().brain.mutate.addNode(node.id, node);
    importedConnector.nodeExpand.expand({ nodeId: node.id, sourceId: folder.sourceId });
    expect(open).not.toHaveBeenCalled();
  });
});

describe("the fold of an opened file node (067)", () => {
  it("is every node of the opened Dataset, hidden by one source that also reaches its bridges", () => {
    const folder = importFolder();
    const node = brainNode(folder.sourceId, GRAPH_PATH);
    // Never opened: nothing to fold yet.
    expect(importedConnector.nodeExpand.foldOf(node)).toBeNull();

    const opened = openGraph(folder.sourceId);
    // Read into the session but not in the Scene: nothing shown to fold.
    expect(importedConnector.nodeExpand.foldOf(node)).toBeNull();

    useSceneDataSourceStore.getState().attachSource(opened.sourceId, opened.sourceName, importedConnector.id);
    const dataset = useImportedDatasetStore.getState().datasets.get(opened.sourceId)!;
    const fold = importedConnector.nodeExpand.foldOf(node)!;
    expect(fold.nodeIds).toEqual([...dataset.index.nodes.keys()]);
    expect(fold.nodeIds.length).toBeGreaterThan(300);
    expect(fold.members).toEqual(derive(all(), [filter("importedDatasetId", "=", opened.sourceId)]));

    // Left the Scene again: Expand brings it back, so there is no fold to offer.
    useSceneDataSourceStore.getState().detachSource(opened.sourceId);
    expect(importedConnector.nodeExpand.foldOf(node)).toBeNull();
  });

  it("is no fold on a file no importer reads, nor on a node that is no file", () => {
    const folder = importFolder();
    openGraph(folder.sourceId);
    expect(importedConnector.nodeExpand.foldOf(brainNode(folder.sourceId, "graphify-out/graph.png"))).toBeNull();
    const dropped = importedConnector.fileImport.importFile({ name: SAMPLE_NAME, text: SAMPLE_TEXT });
    const [first] = useImportedDatasetStore.getState().datasets.get(dropped.sourceId)!.index.nodes.values();
    const node = { ...first!, id: String(first!.id), active: true } as unknown as BrainNodeAttributes;
    expect(importedConnector.nodeExpand.foldOf(node)).toBeNull();
  });
});
