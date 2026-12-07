import { beforeEach, describe, expect, it } from "vitest";

import { asDroppedFile, bikeFullLiaison, bikeLiaison, bikeMetadata } from "./__fixtures__/toyBike";
import { fileContributions } from "./fileContributions";

import { importedConnector } from "@/entities/query/lib/importedConnector";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";

beforeEach(() => {
  useImportedDatasetStore.getState().clear();
});

const importBike = (files = [bikeLiaison(), bikeMetadata()]) => {
  const source =
    files.length === 1
      ? importedConnector.fileImport.importFile(asDroppedFile(files[0]!))
      : importedConnector.fileImport.importTogether(files.map(asDroppedFile))!;
  return getImportedDataset(source.sourceId)!;
};

describe("fileContributions", () => {
  it("says what each of two files gave, in order", () => {
    const dataset = importBike();
    expect(fileContributions(dataset)).toEqual([
      { name: "Toy Bike_liaison_graph.json", gave: "6 Part · 5 links" },
      { name: "Toy Bike_metadata.json", gave: "6 Part · 4 Part group · places" },
    ]);
  });

  it("names a kind as it is shown, after a correction renames it", () => {
    const dataset = importBike();
    const renamed = {
      ...dataset,
      fileMapping: {
        ...dataset.fileMapping,
        readings: { kinds: [{ kind: "Part", rename: "Component", roles: {} }], relations: [] },
      },
    };
    expect(fileContributions(renamed).map((file) => file.gave)).toEqual([
      "6 Component · 5 links",
      "6 Component · 4 Part group · places",
    ]);
  });

  it("gives a single node-link file's node and link counts", () => {
    const dataset = importBike([bikeLiaison()]);
    expect(dataset.fileMapping.kinds).toEqual([]);
    expect(fileContributions(dataset)).toEqual([
      { name: "Toy Bike_liaison_graph.json", gave: "6 nodes · 5 links" },
    ]);
  });

  it("says so when a file gives nothing to the read", () => {
    const dataset = importBike();
    const liaisonOnly = {
      ...dataset,
      fileMapping: {
        ...dataset.fileMapping,
        kinds: dataset.fileMapping.kinds
          .filter((kind) => kind.name === "Part")
          .map((kind) => ({ ...kind, collections: kind.collections.filter((collection) => collection.file === 0) })),
        relations: [],
      },
    };
    expect(fileContributions(liaisonOnly).map((file) => file.gave)).toEqual([
      "6 Part · 5 links",
      "Nothing read from this file",
    ]);
  });

  it("says both files gave places when the export's centre is read first and the metadata's fills in", () => {
    const dataset = importBike([bikeFullLiaison(), bikeMetadata()]);
    expect(dataset.fileMapping.fields).toMatchObject({ position: "center_world", positionFillIns: ["center"] });
    expect(fileContributions(dataset).map((file) => file.gave)).toEqual([
      "6 Part · 5 links · places",
      "6 Part · 4 Part group · places",
    ]);
  });

  it("never uses an em dash", () => {
    for (const file of fileContributions(importBike())) expect(file.gave).not.toContain("—");
  });
});
