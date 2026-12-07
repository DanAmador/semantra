// @vitest-environment jsdom
import { inferMapping, shapeOf, type ReadyMapping } from "@semantra/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The read Worker hands back copies of what it was given (a structured clone each way). A test run
// has no Worker, so the runner is made to copy here as a Worker does: a file's size must come
// through the copy, not ride on an object the read never hands back.
vi.mock("@/entities/query/lib/importedConnector/readRunner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/entities/query/lib/importedConnector/readRunner")>();
  const run = async (task: never, input: never) => structuredClone(await actual.readRunner.run(task, structuredClone(input)));
  return { readRunner: { ...actual.readRunner, run } };
});

// The toy bike's two files: its graph (parts and how they touch) and its parts list with the groups
// that hold them. Read together they are one Dataset.
import { asDroppedFile, bikeLiaison as toyGraph, bikeMetadata as toyParts } from "./__fixtures__/toyBike";
import { importGraphFile, importGraphFromFile, importGraphFromFiles } from "./importGraph";
import { rereadImportedDataset } from "./rereadDataset";
import { GRAPHIFY_SAMPLE, importSampleGraph, refetchSampleGraph } from "./sampleGraphs";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useSavedMappingsStore } from "@/entities/query/lib/importedConnector/savedMappings";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { stackFiles } from "@/features/datasets/drawer/stackFiles";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { queryClient } from "@/shared/api/queryClient";

/**
 * Each file's size as dropped (#204, #203 ruling 10): noted where a `File` is read or a sample is
 * fetched, carried by the one import path to the Dataset, and kept when the Dataset is read again
 * or has files stacked onto it.
 */

/** A small file of Graphify's shape, its ids its own. */
const graphText = (prefix: string, padding = ""): string =>
  JSON.stringify({
    nodes: [
      { id: `${prefix}-a`, label: `${prefix} one`, file_type: "code", community: 0, community_name: "Core" },
      { id: `${prefix}-b`, label: `${prefix} two ${padding}`, file_type: "document", community: 1, community_name: "Docs" },
    ],
    links: [{ source: `${prefix}-a`, target: `${prefix}-b`, relation: "references", confidence: "EXTRACTED" }],
  });

const dropped = (name: string, text: string): File => new File([text], name, { type: "application/json" });

/** The toy's two files as a person drops them. */
const graphFile = (): File => dropped(toyGraph().name, asDroppedFile(toyGraph()).text);
const partsFile = (): File => dropped(toyParts().name, asDroppedFile(toyParts()).text);

/**
 * A made-up Ready mapping for the toy's pair of files, saved as one of Your mappings would be: it
 * reads the graph file first and the parts file second, whatever order they are dropped in.
 */
const PAIR_AS_READ = [toyGraph(), toyParts()];
const PAIR_MAPPING = inferMapping(PAIR_AS_READ);
const TOY_PAIR: ReadyMapping = {
  id: "saved:toy-pair",
  name: "Toy pair",
  shape: shapeOf(PAIR_MAPPING, PAIR_AS_READ),
  mapping: PAIR_MAPPING,
};

/** The Dataset's files as a person is told of them: each name with its size. */
const sizesOf = (sourceId: string): [string, number | undefined][] =>
  getImportedDataset(sourceId)!.files.map((file) => [file.name, file.bytes]);

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  useSavedMappingsStore.getState().replaceAll([]);
  queryClient.clear();
  useSceneSessionStore.getState().showScene();
});

describe("a file's size as dropped", () => {
  it("is noted at the drop or the file picker, from the File itself", async () => {
    const file = dropped("alpha.graph.json", graphText("alpha", "é".repeat(40)));
    const imported = await importGraphFromFile(file);
    expect(file.size).toBeGreaterThan(0);
    // Bytes, not characters: the é's take two each.
    expect(file.size).toBeGreaterThan(graphText("alpha", "é".repeat(40)).length);
    expect(sizesOf(imported.sourceId)).toEqual([["alpha.graph.json", file.size]]);
  });

  it("stays with its own file when a Ready mapping reads the files in another order than they were dropped", async () => {
    useSavedMappingsStore.getState().replaceAll([TOY_PAIR]);
    const graph = graphFile();
    const parts = partsFile();
    expect(graph.size).not.toBe(parts.size);

    // Dropped parts first; the Ready mapping reads the graph first.
    const [imported] = await importGraphFromFiles([parts, graph]);
    const id = imported!.sourceId;
    expect(getImportedDataset(id)!.readWith).toEqual({ id: TOY_PAIR.id, name: "Toy pair" });
    const asRead: [string, number][] = [
      [graph.name, graph.size],
      [parts.name, parts.size],
    ];
    expect(sizesOf(id)).toEqual(asRead);

    // Read fresh, as the data suggests: the Ready mapping lets go, and each file keeps its size.
    expect(await rereadImportedDataset(id, { fresh: true })).toEqual({ ok: true });
    expect(getImportedDataset(id)!.readWith).toBeNull();
    expect(sizesOf(id)).toEqual(asRead);

    // And read with the Ready mapping again, which puts the files in its own order once more.
    expect(await rereadImportedDataset(id, { readWith: TOY_PAIR.id })).toMatchObject({ ok: true });
    expect(getImportedDataset(id)!.readWith).toEqual({ id: TOY_PAIR.id, name: "Toy pair" });
    expect(sizesOf(id)).toEqual(asRead);
  });

  it("stays with its own file when a stack is what makes a Ready mapping fit, and it reorders them", async () => {
    useSavedMappingsStore.getState().replaceAll([TOY_PAIR]);
    const graph = graphFile();
    const parts = partsFile();

    // The parts file alone is read as the data suggests: the Ready mapping needs both.
    const imported = await importGraphFromFile(parts);
    expect(getImportedDataset(imported.sourceId)!.readWith).toBeNull();
    expect(sizesOf(imported.sourceId)).toEqual([[parts.name, parts.size]]);

    // Stacked second, read first: the pair now fits the Ready mapping, in its order.
    expect(await stackFiles(imported.sourceId, [graph], "imported")).toEqual({ ok: true });
    expect(getImportedDataset(imported.sourceId)!.readWith).toEqual({ id: TOY_PAIR.id, name: "Toy pair" });
    expect(sizesOf(imported.sourceId)).toEqual([
      [graph.name, graph.size],
      [parts.name, parts.size],
    ]);
  });

  it("is kept when the Dataset is read again", async () => {
    const file = dropped("alpha.graph.json", graphText("alpha"));
    const imported = await importGraphFromFile(file);

    expect(await rereadImportedDataset(imported.sourceId, { fresh: true })).toEqual({ ok: true });
    expect(sizesOf(imported.sourceId)).toEqual([["alpha.graph.json", file.size]]);
  });

  it("is noted for a file stacked onto a Dataset, beside the sizes it already had", async () => {
    const first = dropped("alpha.graph.json", graphText("alpha"));
    const second = dropped("beta.graph.json", graphText("beta", "a longer name than the first file has"));
    const imported = await importGraphFromFile(first);

    expect(await stackFiles(imported.sourceId, [second], "imported")).toEqual({ ok: true });
    expect(sizesOf(imported.sourceId)).toEqual([
      ["alpha.graph.json", first.size],
      ["beta.graph.json", second.size],
    ]);
  });

  it("is the fetched length for a bundled sample, which has no File", async () => {
    const text = graphText("sample", "ü".repeat(10));
    const bytes = new TextEncoder().encode(text).byteLength;
    expect(bytes).toBeGreaterThan(text.length);

    const imported = await importSampleGraph(GRAPHIFY_SAMPLE, (async () => new Response(text)) as unknown as typeof fetch);
    expect(sizesOf(imported.sourceId)).toEqual([[GRAPHIFY_SAMPLE.fileName, bytes]]);

    // And when a reload fetches the sample again for a saved Scene.
    useImportedDatasetStore.getState().clear();
    const restored = await refetchSampleGraph(GRAPHIFY_SAMPLE, (async () => new Response(text)) as unknown as typeof fetch);
    expect(sizesOf(restored.sourceId)).toEqual([[GRAPHIFY_SAMPLE.fileName, bytes]]);
  });

  it("is unknown for a file handed over as text with no size, and nothing is made up", async () => {
    const imported = await importGraphFile({ name: "alpha.graph.json", text: graphText("alpha") });
    expect(sizesOf(imported.sourceId)).toEqual([["alpha.graph.json", undefined]]);
    expect("bytes" in getImportedDataset(imported.sourceId)!.files[0]!).toBe(false);
  });
});
