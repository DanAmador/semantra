// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

import bikeRdf from "../../../../../core/test/fixtures/bike-ontology.rdf?raw";
import bikeTtl from "../../../../../core/test/fixtures/bike-ontology.ttl?raw";

import { readStackedFiles, stackFiles } from "./stackFiles";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { connectorRegistry } from "@/entities/query/model/connector";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { asDroppedFile, bikeLiaison, bikeMetadata } from "@/features/datasets/model/__fixtures__/toyBike";
import { importGraphFiles } from "@/features/datasets/model/importGraph";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { queryClient } from "@/shared/api/queryClient";

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
  useSceneSessionStore.getState().showScene();
});

/** A dropped `File` holding one of the toy bike's files. */
const droppedFile = (file = bikeMetadata()): File =>
  new File([asDroppedFile(file).text], file.name, { type: "application/json" });

describe("readStackedFiles", () => {
  it("reads each dropped file as JSON, in the order dropped, with its size as dropped (#204)", async () => {
    const dropped = [droppedFile(bikeLiaison()), droppedFile(bikeMetadata())];
    const files = await readStackedFiles(dropped, "imported");
    expect(files).toEqual([
      { name: "Toy Bike_liaison_graph.json", json: bikeLiaison().json, bytes: dropped[0]!.size },
      { name: "Toy Bike_metadata.json", json: bikeMetadata().json, bytes: dropped[1]!.size },
    ]);
    expect(files.every((file) => (file.bytes ?? 0) > 0)).toBe(true);
  });

  it("refuses a file the Dataset's connector does not read", async () => {
    await expect(readStackedFiles([new File(["milk"], "notes.txt")], "imported")).rejects.toThrow(
      'Couldn\'t stack "notes.txt". Only graph files (.json, .rdf, .owl, .ttl) can be stacked.',
    );
  });

  it("reads a dropped .ttl file the way it reads the same graph as .rdf", async () => {
    const dropped = [new File([bikeTtl], "bike-ontology.ttl"), new File([bikeRdf], "bike-ontology.rdf")];
    const [turtle, xml] = await readStackedFiles(dropped, "imported");
    const sorted = (json: unknown) => {
      const graph = json as { nodes: { id: string }[]; links: unknown[] };
      return { nodes: [...graph.nodes].sort((a, b) => a.id.localeCompare(b.id)), links: graph.links.length };
    };
    expect(turtle!.name).toBe("bike-ontology.ttl");
    expect((turtle!.json as { nodes: unknown[] }).nodes.length).toBeGreaterThan(10);
    expect(sorted(turtle!.json)).toEqual(sorted(xml!.json));
  });

  it("imports a dropped .ttl file as a Dataset, as an .rdf one is", async () => {
    const [turtle] = await importGraphFiles([{ name: "bike-ontology.ttl", text: bikeTtl }]);
    const [xml] = await importGraphFiles([{ name: "bike-ontology.rdf", text: bikeRdf }]);
    expect(getImportedDataset(turtle!.sourceId)?.files.map((file) => file.name)).toEqual(["bike-ontology.ttl"]);
    expect(turtle!.nodeCount).toBeGreaterThan(10);
    expect([turtle!.nodeCount, turtle!.linkCount, turtle!.kindLabel]).toEqual([xml!.nodeCount, xml!.linkCount, xml!.kindLabel]);
  });

  it("reads a big file without refusing it upfront when the connector has no size limit", async () => {
    const big = new File(['{"nodes": [{"id": "a"}], "links": []}'], "big.json");
    Object.defineProperty(big, "size", { value: 60 * 1024 * 1024 });
    const files = await readStackedFiles([big], "imported");
    expect(files).toHaveLength(1);
    expect(files[0]!.bytes).toBe(60 * 1024 * 1024);
  });

  it("refuses a file over the connector's size limit when declared, without reading it", async () => {
    const big = new File(["{}"], "big.json");
    Object.defineProperty(big, "size", { value: 60 * 1024 * 1024 });
    Object.defineProperty(big, "text", { value: () => Promise.reject(new Error("read")) });
    const getSpy = vi.spyOn(connectorRegistry, "get").mockReturnValueOnce({
      ...connectorRegistry.get("imported")!,
      fileImport: {
        ...connectorRegistry.get("imported")!.fileImport!,
        maxBytes: 10 * 1024 * 1024,
      },
    });
    await expect(readStackedFiles([big], "imported")).rejects.toThrow(
      'Couldn\'t stack "big.json". It is larger than 10 MB. Try a smaller file.',
    );
    getSpy.mockRestore();
  });

  it("says so when a file is not JSON", async () => {
    await expect(readStackedFiles([new File(["{ not json"], "broken.json")], "imported")).rejects.toThrow(
      'Couldn\'t stack "broken.json". It is not valid JSON, so it can\'t be read as a graph.',
    );
  });

  it("says so when a file can't be read", async () => {
    const unreadable = new File(["{}"], "gone.json");
    Object.defineProperty(unreadable, "text", { value: () => Promise.reject(new Error("NotReadableError")) });
    await expect(readStackedFiles([unreadable], "imported")).rejects.toThrow(
      'Couldn\'t stack "gone.json". The file could not be read.',
    );
  });
});

describe("stackFiles", () => {
  const importLiaison = async (): Promise<string> => {
    const [imported] = await importGraphFiles([asDroppedFile(bikeLiaison())]);
    return imported!.sourceId;
  };

  it("stacks dropped files onto the Dataset, which keeps its id", async () => {
    const datasetId = await importLiaison();
    await expect(stackFiles(datasetId, [droppedFile()], "imported")).resolves.toEqual({ ok: true });
    expect(getImportedDataset(datasetId)?.files.map((file) => file.name)).toEqual([
      "Toy Bike_liaison_graph.json",
      "Toy Bike_metadata.json",
    ]);
    expect(useImportedDatasetStore.getState().datasets.size).toBe(1);
  });

  it("reports a file it can't read, and leaves the Dataset as it was", async () => {
    const datasetId = await importLiaison();
    const before = getImportedDataset(datasetId);
    await expect(stackFiles(datasetId, [new File(["{ not json"], "broken.json")], "imported")).resolves.toEqual({
      ok: false,
      message: 'Couldn\'t stack "broken.json". It is not valid JSON, so it can\'t be read as a graph.',
    });
    expect(getImportedDataset(datasetId)).toBe(before);
  });
});
