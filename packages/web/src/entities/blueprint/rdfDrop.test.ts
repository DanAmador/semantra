// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { blueprintToRdfXml, blueprintToTurtle, type Blueprint } from "@semantra/core";
import { beforeEach, describe, expect, it } from "vitest";

import { getDatasetBlueprint } from "./datasetBlueprint";

import { importedConnector } from "@/entities/query/lib/importedConnector";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { showClassesAsGraph } from "@/features/datasets/model/rereadDataset";

/** The Marie Curie Scene's Blueprint after two expands (`sceneBlueprint.test.ts`), plus a relation with two kind pairs. */
const marieCurie: Blueprint = {
  kinds: [
    { name: "human", wikidataId: "Q5", count: 2, fields: [] },
    { name: "city", wikidataId: "Q515", count: 2, fields: [] },
    { name: "university", wikidataId: "Q3918", count: 1, fields: [] },
  ],
  relations: [
    { name: "educated at", wikidataId: "P69", count: 2, directed: false, character: "unknown", pairs: [{ from: "human", to: "university", count: 2 }] },
    { name: "place of birth", wikidataId: "P19", count: 2, directed: false, character: "unknown", pairs: [{ from: "human", to: "city", count: 2 }] },
    { name: "spouse", wikidataId: "P26", count: 1, directed: false, character: "unknown", pairs: [{ from: "human", to: "human", count: 1 }] },
    { name: "residence", wikidataId: "P551", count: 2, directed: false, character: "unknown", pairs: [{ from: "human", to: "city", count: 1 }, { from: "university", to: "city", count: 1 }] },
  ],
  fields: [],
};

const shape = (blueprint: Blueprint | undefined) => ({
  kinds: (blueprint?.kinds ?? []).map(({ name, wikidataId }) => ({ name, wikidataId })).sort((a, b) => (a.name < b.name ? -1 : 1)),
  relations: (blueprint?.relations ?? [])
    .map(({ name, wikidataId, character, pairs }) => ({ name, wikidataId, character, pairs: pairs.map((pair) => `${pair.from} → ${pair.to}`).sort() }))
    .sort((a, b) => (a.name < b.name ? -1 : 1)),
});

const drop = (name: string, text: string) => importedConnector.fileImport.importFile({ name, text }).sourceId;

beforeEach(() => {
  useImportedDatasetStore.getState().clear();
});

describe.each([
  ["Turtle", "Wikidata.ttl", blueprintToTurtle],
  ["RDF/XML", "Wikidata.owl", blueprintToRdfXml],
])("the exported %s of a Wikidata Blueprint, dropped back", (_format, fileName, write) => {
  const text = write(marieCurie, { datasetName: "Wikidata" });

  it("is an empty Dataset whose Blueprint is the same: kinds, relations and Wikidata ids", () => {
    const id = drop(fileName, text);
    expect(getImportedDataset(id)?.payload.nodes).toEqual([]);
    expect(shape(getDatasetBlueprint(id))).toEqual(shape(marieCurie));
  });

  it("can be read as a graph of its classes instead, as a drop did before", async () => {
    const id = drop(fileName, text);
    expect(await showClassesAsGraph(id)).toEqual({ ok: true });
    const dataset = getImportedDataset(id)!;
    expect(dataset.files[0]!.declared).toBeUndefined();
    expect(dataset.payload.nodes.map((node) => node.label).sort()).toEqual(
      expect.arrayContaining(["city", "human", "spouse", "university"]),
    );
    expect(getDatasetBlueprint(id)?.kinds.map((kind) => kind.name).sort()).toEqual(["Class", "ObjectProperty"]);
  });
});

describe("an RDF file of classes and instances", () => {
  it("still drops as its graph, as before", () => {
    const text = readFileSync(resolve(__dirname, "../../../../core/test/fixtures/bike-ontology.rdf"), "utf8");
    const id = drop("bike-ontology.rdf", text);
    const dataset = getImportedDataset(id)!;
    expect(dataset.files[0]!.declared).toBeUndefined();
    expect(dataset.payload.nodes.length).toBeGreaterThan(0);
    expect(dataset.payload.nodes.map((node) => node.label)).toContain("Road bike");
  });
});
