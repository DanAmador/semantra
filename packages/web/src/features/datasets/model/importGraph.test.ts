import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { GraphImportError, importGraphFile, importGraphFromFile, importerFor } from "./importGraph";
import { GRAPHIFY_SAMPLE, importSampleGraph, sampleGraphForSourceName, sampleGraphUrl } from "./sampleGraphs";

import { useGraphStore } from "@/entities/brain/store";
import { remoteQueryIdFor } from "@/entities/query/command/remoteCommandHandler";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { parseCommandText } from "@/entities/query/command/text/parseCommandText";
import { parseRemoteQuery } from "@/entities/query/command/text/parseRemoteQuery";
import type { QueryTextContext } from "@/entities/query/command/text/queryTextTypes";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { importedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import { queryResultNodeIds } from "@/entities/query/lib/queryResultRegistry";
import { resultIdForNamedQuery } from "@/entities/query/model/namedQuery";
import { isUserQuery } from "@/entities/query/model/queryOrigin";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { removeStructuralQuery } from "@/features/scene/query-explorer/structuralQueryControls";
import { queryClient } from "@/shared/api/queryClient";

const SAMPLE_TEXT = readFileSync(
  new URL("../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url),
  "utf8",
);

const importSample = () => importGraphFile({ name: GRAPHIFY_SAMPLE.fileName, text: SAMPLE_TEXT });

const contextFor = (source: { sourceId: string; sourceName: string; connectorId: string }): QueryTextContext => ({
  knownKinds: [],
  entities: [],
  selectedNodeIds: [],
  selectedEdgeKeys: [],
  dataSources: [source],
  activeSourceId: source.sourceId,
});

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
});

describe("importGraphFile", () => {
  it("picks the importer from the registry by file extension", () => {
    expect(importerFor("graph.json")?.fileImport).toBeDefined();
    expect(importerFor("GRAPH.JSON")?.fileImport).toBeDefined();
    expect(importerFor("notes.txt")).toBeUndefined();
  });

  it("puts all 393 nodes and 515 links in the Scene through attach + one user load query", async () => {
    const imported = await importSample();
    expect(imported).toMatchObject({ sourceName: "obsidian-library-linker", kindLabel: "Graphify import" });

    const graph = useGraphStore.getState().brain.graph;
    expect(graph.order).toBe(393);
    expect(graph.size).toBe(515);

    const source = useSceneDataSourceStore.getState().attachedSources.get(imported.sourceId);
    expect(source).toMatchObject({ sourceName: "obsidian-library-linker", status: "loaded" });

    const loads = useNamedQueryStore
      .getState()
      .queries.filter((query) => query.producer.kind === "remote" && query.producer.plan.operation.kind === "load");
    expect(loads).toHaveLength(1);
    // User-authored, so the result-framing seam frames it.
    expect(isUserQuery(loads[0]!)).toBe(true);
    expect(loads[0]!.label).toBe("Load obsidian-library-linker");
  });

  it("keeps each node's own community through ingest (no same-label merge leaks)", async () => {
    await importSample();
    const graph = useGraphStore.getState().brain.graph;
    let epub = 0;
    graph.forEachNode((_id, attrs) => {
      if ((attrs.properties as Record<string, unknown> | undefined)?.community_name === "EPUB Bible Import") epub += 1;
    });
    expect(epub).toBe(28);
  });

  it("makes communities queryable: `find nodes where community: EPUB Bible Import` returns 28", async () => {
    const imported = await importSample();
    const proposal = await parseRemoteQuery(
      "find nodes where community: EPUB Bible Import",
      contextFor(imported),
    );
    expect(proposal?.unresolved).toEqual([]);
    expect(proposal?.plan.connectorId).toBe(imported.connectorId);
    await runQueryCommand({ family: "remote", proposal: proposal! });

    const query = useNamedQueryStore.getState().queries.find((q) => q.id === remoteQueryIdFor(proposal!));
    expect(queryResultNodeIds(resultIdForNamedQuery(query!)).size).toBe(28);
  });

  it("finds a node by name and paths between two imported nodes through the grammar", async () => {
    const imported = await importSample();
    const context = contextFor(imported);

    const find = await parseRemoteQuery("find BibleEpubImportService depth 1", context);
    expect(find?.unresolved).toEqual([]);
    await runQueryCommand({ family: "remote", proposal: find! });
    const findQuery = useNamedQueryStore.getState().queries.find((q) => q.id === remoteQueryIdFor(find!));
    expect(queryResultNodeIds(resultIdForNamedQuery(findQuery!)).size).toBe(22);

    const path = await parseRemoteQuery("fetch path BibleEpubImportService to BibleTextFetcher", context);
    expect(path?.unresolved).toEqual([]);
    await runQueryCommand({ family: "remote", proposal: path! });
    const pathQuery = useNamedQueryStore.getState().queries.find((q) => q.id === remoteQueryIdFor(path!));
    expect(queryResultNodeIds(resultIdForNamedQuery(pathQuery!)).size).toBeGreaterThan(1);
  });

  it("the palette offers imported rows even while Wikidata is the active source", async () => {
    const imported = await importSample();
    const context: QueryTextContext = {
      ...contextFor(imported),
      activeSourceId: "demo-wikidata",
      dataSources: [
        { sourceId: "demo-wikidata", sourceName: "Wikidata Explorer", connectorId: "wikidata", attached: true },
        { sourceId: imported.sourceId, sourceName: imported.sourceName, connectorId: imported.connectorId, attached: true },
      ],
    };
    const rows = parseCommandText("find nodes where community: EPUB Bible Import", context);
    const community = rows.find((row) => row.label === "Community EPUB Bible Import (28 nodes)");
    expect(community).toBeDefined();
    await runQueryCommand(community!.commands[0]!);
    const command = community!.commands[0]!;
    const proposal = command.family === "remote" ? command.proposal : undefined;
    const query = useNamedQueryStore.getState().queries.find((q) => q.id === remoteQueryIdFor(proposal!));
    expect(queryResultNodeIds(resultIdForNamedQuery(query!)).size).toBe(28);

    expect(parseCommandText("find BibleEpubImportService", context).map((row) => row.label)).toContain(
      "Find BibleEpubImportService in obsidian-library-linker",
    );
  });

  it("is idempotent: the same file twice keeps one source and one load query", async () => {
    await importSample();
    await importSample();
    expect(useImportedDatasetStore.getState().datasets.size).toBe(1);
    const loads = useNamedQueryStore
      .getState()
      .queries.filter((query) => query.producer.kind === "remote" && query.producer.plan.operation.kind === "load");
    expect(loads).toHaveLength(1);
    expect(useGraphStore.getState().brain.graph.order).toBe(393);
  });

  it.each([
    [{ name: "broken.json", text: "{ nope" }, /Couldn't import "broken\.json"\. This file is not valid JSON/],
    [{ name: "list.json", text: '{"links": []}' }, /Couldn't import "list\.json"\. This file has no "nodes" list/],
    [{ name: "notes.txt", text: "hello" }, /Couldn't import "notes\.txt"\. Only graph files \(\.json, \.rdf, \.owl, \.ttl\) can be imported\./],
  ])("rejects %o with an inline-ready message and changes nothing", async (file, message) => {
    await expect(importGraphFile(file)).rejects.toThrow(GraphImportError);
    await expect(importGraphFile(file)).rejects.toThrow(message);
    expect(useNamedQueryStore.getState().queries).toEqual([]);
    expect(useGraphStore.getState().brain.graph.order).toBe(0);
  });
});

describe("importGraphFromFile", () => {
  it("does not refuse big files upfront and attempts to read and parse them", async () => {
    const file = new File(['{"nodes": [{"id": "a"}], "links": []}'], "huge.json", { type: "application/json" });
    Object.defineProperty(file, "size", { value: 60 * 1024 * 1024 });
    const text = vi.spyOn(file, "text");
    const imported = await importGraphFromFile(file);
    expect(text).toHaveBeenCalled();
    expect(imported.nodeCount).toBe(1);
  });
});

describe("node menu expand on an imported node", () => {
  it("offers Expand while file neighbours are missing, and Expand brings them in", async () => {
    const imported = await importSample();
    const connector = importerFor(GRAPHIFY_SAMPLE.fileName)!;
    const hubId = `${imported.sourceId}:src_services_bibleepubimportservice_bibleepubimportservice`;
    const hub = () => useGraphStore.getState().brain.graph.getNodeAttributes(hubId)!;

    // Whole file loaded: every neighbour is present, nothing to expand.
    expect(connector.nodeExpand!.isExpanded(hub())).toBe(true);

    // Only the hub in the scene: remove the load query, then find the hub alone.
    const load = useNamedQueryStore.getState().queries.find((q) => q.label === "Load obsidian-library-linker")!;
    removeStructuralQuery(load.id);
    const context = contextFor(imported);
    const find = await parseRemoteQuery("find BibleEpubImportService", context);
    await runQueryCommand({ family: "remote", proposal: find! });
    expect(useGraphStore.getState().brain.graph.order).toBe(1);
    expect(connector.nodeExpand!.isExpanded(hub())).toBe(false);

    connector.nodeExpand!.expand({ nodeId: hubId, sourceId: imported.sourceId });
    await vi.waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBe(22));
    expect(connector.nodeExpand!.isExpanded(hub())).toBe(true);
  });
});

describe("importSampleGraph", () => {
  it("fetches the sample from the app's base URL, never /api/v1", async () => {
    const fetchImpl = vi.fn(async (_url: string) => new Response(SAMPLE_TEXT));
    const imported = await importSampleGraph(GRAPHIFY_SAMPLE, fetchImpl as unknown as typeof fetch);
    expect(fetchImpl).toHaveBeenCalledWith(sampleGraphUrl(GRAPHIFY_SAMPLE));
    expect(String(fetchImpl.mock.calls[0]?.[0])).not.toContain("/api/");
    expect(imported.nodeCount).toBe(393);
  });

  it("names the Dataset as the Graphify sample of its codebase, on the id the file itself gets (#179)", async () => {
    const fetchImpl = vi.fn(async (_url: string) => new Response(SAMPLE_TEXT));
    const imported = await importSampleGraph(GRAPHIFY_SAMPLE, fetchImpl as unknown as typeof fetch);
    expect(imported.sourceName).toBe("Graphify sample · obsidian-library-linker");
    expect(useSceneDataSourceStore.getState().attachedSources.get(imported.sourceId)?.sourceName).toBe(
      "Graphify sample · obsidian-library-linker",
    );
    // A saved Scene finds the sample by its id, which the file name and content set, not the name.
    expect(imported.sourceId).toBe(importedDatasetId(GRAPHIFY_SAMPLE.fileName, SAMPLE_TEXT));
  });

  it("finds the sample for a restored source by its name, or by its file stem for older saves", () => {
    expect(sampleGraphForSourceName("Graphify sample · obsidian-library-linker")).toBe(GRAPHIFY_SAMPLE);
    expect(sampleGraphForSourceName("obsidian-library-linker")).toBe(GRAPHIFY_SAMPLE);
    expect(sampleGraphForSourceName("some-other-graph")).toBeUndefined();
  });

  it("respects a non-root base path", () => {
    expect(sampleGraphUrl(GRAPHIFY_SAMPLE, "/semantic-graph/")).toBe(
      "/semantic-graph/samples/obsidian-library-linker.graph.json",
    );
    expect(sampleGraphUrl(GRAPHIFY_SAMPLE, "/app")).toBe("/app/samples/obsidian-library-linker.graph.json");
  });

  it("explains a failed download", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 404 }));
    await expect(importSampleGraph(GRAPHIFY_SAMPLE, fetchImpl as unknown as typeof fetch)).rejects.toThrow(
      /sample graph couldn't be downloaded/,
    );
  });
});
