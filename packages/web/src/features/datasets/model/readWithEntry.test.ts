import { readFileSync } from "node:fs";

import {
  GRAPHIFY_READY_MAPPING,
  inferMapping,
  parseGraphFiles,
  shapeOf,
  summarizeBlueprint,
  type ReadyMapping,
} from "@semantra/core";
import { beforeEach, describe, expect, it } from "vitest";

import { asDroppedFile, bikeLiaison, bikeMetadata } from "./__fixtures__/toyBike";
import { GraphImportError, importGraphFile, importGraphFiles } from "./importGraph";
import { rereadImportedDataset } from "./rereadDataset";
import { GRAPHIFY_SAMPLE, importSampleGraph } from "./sampleGraphs";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useSavedMappingsStore } from "@/entities/query/lib/importedConnector/savedMappings";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { queryClient } from "@/shared/api/queryClient";

/**
 * Reading files with the entry they were dropped on (#195): the Connector library's entries each
 * have a drop zone that reads with that entry's Ready mapping, whatever else fits. It is the one
 * import path (`importGraphFile`, `importGraphFiles`), told what to read with.
 */

const SAMPLE = {
  name: "graph.json",
  text: readFileSync(new URL("../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url), "utf8"),
};

/** One of Your mappings that fits Graphify's file too. A drop tries it first: a person's own reading wins. */
const MINE: ReadyMapping = { ...GRAPHIFY_READY_MAPPING, id: "saved:mine", name: "My reading" };

const bikeFiles = () => [bikeLiaison(), bikeMetadata()];
const bikeDropped = () => bikeFiles().map(asDroppedFile);

/** The made-up toy bike's two files as one of Your mappings, with Part shown as Component. */
const bikeMapping = (): ReadyMapping => {
  const files = bikeFiles();
  const inferred = inferMapping(files);
  const mapping = { ...inferred, readings: { ...inferred.readings, kinds: [{ kind: "Part", rename: "Component", roles: {} }] } };
  return {
    id: "saved:bike",
    name: "Toy bike",
    shape: shapeOf(mapping, files),
    mapping,
    summary: summarizeBlueprint(parseGraphFiles(files).blueprint),
  };
};

/** A small file of Graphify's shape. Its ids carry `label`, so two of them share nothing and are not one graph in parts. */
const graphifyFile = (name: string, label: string) => ({
  name,
  text: JSON.stringify({
    nodes: [
      { id: `${label}-a`, label, file_type: "code", community: 0, community_name: "Core" },
      { id: `${label}-b`, label: `${label} too`, file_type: "code", community: 0, community_name: "Core" },
    ],
    links: [{ source: `${label}-a`, target: `${label}-b`, relation: "calls", confidence: "EXTRACTED" }],
  }),
});

/** A plain node-link file: nothing but inference reads it. */
const PLAIN_JSON = { nodes: [{ id: "x" }, { id: "y" }], links: [{ source: "x", target: "y" }] };

/** What the Scene and its Queries are, to check that a refusal changed none of it. */
const snapshot = () => ({
  datasets: [...useImportedDatasetStore.getState().datasets].map(([id, dataset]) => [id, dataset.readWith, dataset.files.length]),
  sources: [...useSceneDataSourceStore.getState().attachedSources.keys()],
  queries: useNamedQueryStore.getState().queries.map((query) => [query.id, query.enabled]),
  nodes: useGraphStore.getState().brain.graph.order,
});

const save = (...saved: ReadyMapping[]) => useSavedMappingsStore.getState().replaceAll(saved);
const loads = () =>
  useNamedQueryStore
    .getState()
    .queries.filter((query) => query.producer.kind === "remote" && query.producer.plan.operation.kind === "load");
const kindsInScene = (): Set<string> => {
  const kinds = new Set<string>();
  useGraphStore.getState().brain.graph.forEachNode((_id, attrs) => kinds.add(String(attrs.type)));
  return kinds;
};

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  useSavedMappingsStore.getState().replaceAll([]);
  queryClient.clear();
});

describe("an import told what to read with", () => {
  it("reads the file with the chosen Ready mapping, whatever else fits it", async () => {
    save(MINE);
    // A drop anywhere is read with the first that fits: the person's own.
    const dropped = await importGraphFile(SAMPLE);
    expect(getImportedDataset(dropped.sourceId)?.readWith).toEqual({ id: "saved:mine", name: "My reading" });

    useImportedDatasetStore.getState().clear();
    const chosen = await importGraphFile(SAMPLE, { readWith: GRAPHIFY_READY_MAPPING.id });
    expect(getImportedDataset(chosen.sourceId)?.readWith).toEqual({ id: "graphify", name: "Graphify" });
    expect(chosen.kindLabel).toBe("Graphify import");
    expect(useGraphStore.getState().brain.graph.order).toBe(393);
  });

  it("imports nothing when the file does not have the chosen mapping's shape, and says so", async () => {
    const plain = { name: "plain.json", text: JSON.stringify({ nodes: [{ id: "a" }, { id: "b" }], links: [{ source: "a", target: "b" }] }) };
    await expect(importGraphFile(plain, { readWith: "graphify" })).rejects.toThrow(GraphImportError);
    await expect(importGraphFile(plain, { readWith: "graphify" })).rejects.toThrow(
      'Couldn\'t import "plain.json". This file does not have the shape Graphify reads.',
    );
    expect(useImportedDatasetStore.getState().datasets.size).toBe(0);
    expect(useNamedQueryStore.getState().queries).toEqual([]);
    expect(useGraphStore.getState().brain.graph.order).toBe(0);
    // Dropped anywhere else, the same file is read as the data suggests.
    expect(getImportedDataset((await importGraphFile(plain)).sourceId)?.readWith).toBeNull();
  });

  it("reads files dropped together with a chosen mapping of several files as one Dataset", async () => {
    save(bikeMapping());
    const imported = await importGraphFiles([...bikeDropped()].reverse(), { readWith: "saved:bike" });
    expect(imported).toHaveLength(1);
    const dataset = getImportedDataset(imported[0]!.sourceId)!;
    expect(dataset.readWith).toEqual({ id: "saved:bike", name: "Toy bike" });
    // In the mapping's order of files, whichever way they were dropped.
    expect(dataset.files.map((file) => file.name)).toEqual(["Toy Bike_liaison_graph.json", "Toy Bike_metadata.json"]);
    expect(kindsInScene()).toEqual(new Set(["Component", "Part group"]));
  });

  it("imports nothing when the files are not the ones the chosen mapping reads", async () => {
    save(bikeMapping());
    await expect(importGraphFiles([bikeDropped()[0]!], { readWith: "saved:bike" })).rejects.toThrow(
      "This file does not have the shape Toy bike reads.",
    );
    await expect(importGraphFiles([SAMPLE, bikeDropped()[1]!], { readWith: "saved:bike" })).rejects.toThrow(
      "These files do not have the shape Toy bike reads.",
    );
    expect(useImportedDatasetStore.getState().datasets.size).toBe(0);
    expect(useGraphStore.getState().brain.graph.order).toBe(0);
  });

  it("says so when the chosen mapping is no longer here", async () => {
    await expect(importGraphFile(SAMPLE, { readWith: "saved:gone" })).rejects.toThrow(
      "The mapping chosen to read these files is no longer here.",
    );
    expect(useImportedDatasetStore.getState().datasets.size).toBe(0);
  });

  it("reads files that were already a Dataset again in place with the chosen mapping: same id, same load Query", async () => {
    // Dropped when nothing fit them: read as the data suggests.
    const [first] = await importGraphFiles(bikeDropped());
    expect(getImportedDataset(first!.sourceId)?.readWith).toBeNull();
    expect(kindsInScene()).toEqual(new Set(["Part", "Part group"]));

    save(bikeMapping());
    const [again] = await importGraphFiles(bikeDropped(), { readWith: "saved:bike" });
    expect(again!.sourceId).toBe(first!.sourceId);
    expect(again!.kindLabel).toBe("Toy bike import");
    expect(getImportedDataset(first!.sourceId)?.readWith).toEqual({ id: "saved:bike", name: "Toy bike" });
    expect(useImportedDatasetStore.getState().datasets.size).toBe(1);
    expect(loads()).toHaveLength(1);
    // The Scene follows through its Queries: the parts are Components now.
    expect(kindsInScene()).toEqual(new Set(["Component", "Part group"]));
  });
});

describe("several files that each have the chosen mapping's shape", () => {
  const two = () => [graphifyFile("alpha.graph.json", "Alpha"), graphifyFile("beta.graph.json", "Gamma")];

  it("become a Dataset each, read with it: the same outcome as dropping them anywhere else", async () => {
    const anywhere = await importGraphFiles(two());
    expect(anywhere.map((graph) => getImportedDataset(graph.sourceId)?.readWith?.id)).toEqual(["graphify", "graphify"]);

    useImportedDatasetStore.getState().clear();
    save(MINE);
    const onEntry = await importGraphFiles(two(), { readWith: GRAPHIFY_READY_MAPPING.id });
    expect(onEntry.map((graph) => graph.sourceName)).toEqual(["alpha", "beta"]);
    // With Graphify, though the person's own mapping fits them too and a plain drop would take it.
    expect(onEntry.map((graph) => getImportedDataset(graph.sourceId)?.readWith?.id)).toEqual(["graphify", "graphify"]);
    expect(useImportedDatasetStore.getState().datasets.size).toBe(2);
    expect(loads()).toHaveLength(2);
  });

  it("change nothing when one of them is not the chosen mapping's: every file is read before any is opened", async () => {
    await importGraphFile(graphifyFile("kept.graph.json", "Kept"));
    const before = snapshot();
    const misfit = { name: "plain.json", text: JSON.stringify(PLAIN_JSON) };
    await expect(importGraphFiles([...two(), misfit], { readWith: "graphify" })).rejects.toThrow(
      'Couldn\'t import "plain.json". This file does not have the shape Graphify reads.',
    );
    // The two that fit were read, then forgotten again: nothing of this drop is left.
    expect(snapshot()).toEqual(before);
  });

  it("are refused as a whole by a mapping that reads several files together", async () => {
    save(bikeMapping());
    await expect(importGraphFiles([...two(), graphifyFile("third.json", "Third")], { readWith: "saved:bike" })).rejects.toThrow(
      'Couldn\'t import "alpha.graph.json, beta.graph.json, third.json". These files do not have the shape Toy bike reads.',
    );
    expect(useImportedDatasetStore.getState().datasets.size).toBe(0);
  });
});

describe("a refused read changes nothing", () => {
  /** A Graphify Dataset with a second, unrelated file stacked on it (so read by inference), then hidden with its eye. */
  const hiddenStacked = async () => {
    const first = await importGraphFile(graphifyFile("one.json", "Alpha"));
    expect(await rereadImportedDataset(first.sourceId, { addFiles: [{ name: "notes.json", json: PLAIN_JSON }] })).toEqual({ ok: true });
    expect(getImportedDataset(first.sourceId)).toMatchObject({ readWith: null, files: [{ name: "one.json" }, { name: "notes.json" }] });
    const load = loads()[0]!;
    useNamedQueryStore.getState().upsert({ ...load, enabled: false });
    return first;
  };

  it("refuses the file of a Dataset that has files stacked on it the chosen mapping cannot read, and leaves it hidden", async () => {
    const first = await hiddenStacked();
    const before = snapshot();
    // One genuine Graphify file, named in the singular, with the usual prefix.
    await expect(importGraphFile(graphifyFile("one.json", "Alpha"), { readWith: "graphify" })).rejects.toThrow(
      'Couldn\'t import "one.json". It is already the Dataset “one”, and Graphify cannot read the files stacked on it since.',
    );
    await expect(importGraphFile(graphifyFile("one.json", "Alpha"), { readWith: "graphify" })).rejects.toThrow(GraphImportError);
    expect(snapshot()).toEqual(before);
    expect(loads()[0]!.enabled).toBe(false);
    // The same file dropped anywhere lands on the Dataset as it is.
    expect((await importGraphFile(graphifyFile("one.json", "Alpha"))).sourceId).toBe(first.sourceId);
  });

  it("checks the fit before anything is opened: a misfit leaves a hidden Dataset hidden and no Query switched on", async () => {
    await hiddenStacked();
    const before = snapshot();
    await expect(importGraphFile({ name: "plain.json", text: JSON.stringify(PLAIN_JSON) }, { readWith: "graphify" })).rejects.toThrow(
      'Couldn\'t import "plain.json". This file does not have the shape Graphify reads.',
    );
    expect(snapshot()).toEqual(before);
  });
});

describe("corrections, when files are read again with a chosen mapping", () => {
  /** A Graphify Dataset whose kind `code` was renamed Module. */
  const corrected = async () => {
    const first = await importGraphFile(graphifyFile("one.json", "Alpha"));
    const dataset = getImportedDataset(first.sourceId)!;
    const result = await rereadImportedDataset(first.sourceId, {
      mapping: {
        ...dataset.fileMapping,
        readings: { ...dataset.fileMapping.readings, kinds: [...dataset.fileMapping.readings.kinds.filter((kind) => kind.kind !== "code"), { kind: "code", rename: "Module", roles: {} }] },
      },
    });
    expect(result).toEqual({ ok: true });
    expect(kindsInScene()).toEqual(new Set(["Module"]));
    return first;
  };

  it("are kept when the files are dropped on the entry that already read them", async () => {
    const first = await corrected();
    const again = await importGraphFile(graphifyFile("one.json", "Alpha"), { readWith: "graphify" });
    expect(again.sourceId).toBe(first.sourceId);
    expect(again.correctionsDropped).toBeUndefined();
    expect(kindsInScene()).toEqual(new Set(["Module"]));
  });

  it("are dropped when another entry reads them, and the import says so", async () => {
    const first = await corrected();
    save(MINE);
    const again = await importGraphFile(graphifyFile("one.json", "Alpha"), { readWith: "saved:mine" });
    expect(again.sourceId).toBe(first.sourceId);
    expect(getImportedDataset(first.sourceId)?.readWith).toEqual({ id: "saved:mine", name: "My reading" });
    expect(kindsInScene()).toEqual(new Set(["code"]));
    expect(again.correctionsDropped).toBe(true);
    // The handoff to the caller is not part of what an import reports.
    expect("readAgainWith" in again).toBe(false);
  });

  it("are not said to be dropped when the Dataset had none", async () => {
    const [first] = await importGraphFiles(bikeDropped());
    save(bikeMapping());
    const [again] = await importGraphFiles(bikeDropped(), { readWith: "saved:bike" });
    expect(again!.sourceId).toBe(first!.sourceId);
    expect(again!.correctionsDropped).toBeUndefined();
  });
});

describe("a bundled sample read with the entry that offers it", () => {
  it("is read with that entry's Ready mapping, whatever else fits", async () => {
    save(MINE);
    const fetchImpl = (async () => new Response(SAMPLE.text)) as unknown as typeof fetch;
    // As a plain import it is read with the first that fits: the person's own mapping.
    const plain = await importSampleGraph(GRAPHIFY_SAMPLE, fetchImpl);
    expect(getImportedDataset(plain.sourceId)?.readWith?.id).toBe("saved:mine");

    useImportedDatasetStore.getState().clear();
    expect(GRAPHIFY_SAMPLE.readyMappingId).toBe(GRAPHIFY_READY_MAPPING.id);
    const chosen = await importSampleGraph(GRAPHIFY_SAMPLE, fetchImpl, { readWith: GRAPHIFY_SAMPLE.readyMappingId });
    expect(getImportedDataset(chosen.sourceId)?.readWith).toEqual({ id: "graphify", name: "Graphify" });
  });
});

describe("a Dataset read again with a chosen Ready mapping", () => {
  it("is read with it in place, and keeps its reading when the mapping cannot read its files", async () => {
    save(bikeMapping());
    const [bike] = await importGraphFiles(bikeDropped());
    expect(getImportedDataset(bike!.sourceId)?.readWith?.name).toBe("Toy bike");

    expect(await rereadImportedDataset(bike!.sourceId, { readWith: "graphify" })).toEqual({
      ok: false,
      message: "These files do not have the shape Graphify reads.",
    });
    expect(getImportedDataset(bike!.sourceId)?.readWith?.name).toBe("Toy bike");

    expect(await rereadImportedDataset(bike!.sourceId, { readWith: "saved:gone" })).toEqual({
      ok: false,
      message: "The mapping chosen to read these files is no longer here.",
    });
  });
});
