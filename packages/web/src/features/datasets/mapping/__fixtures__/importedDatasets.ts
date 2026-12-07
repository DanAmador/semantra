import type { Mapping } from "@semantra/core";

// Vite reads it as text, so the fixture loads under jsdom as well as node.
import GRAPHIFY_TEXT from "../../../../../../core/test/fixtures/graphify-obsidian-library-linker.json?raw";
import { asDroppedFile, bikeFullLiaison, bikeLiaison, bikeMetadata } from "../../model/__fixtures__/toyBike";
import { importGraphFiles } from "../../model/importGraph";
import { rereadImportedDataset } from "../../model/rereadDataset";

import { useGraphStore } from "@/entities/brain/store";
import type { ImportedDataset } from "@/entities/query/lib/importedConnector/datasetGraph";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { queryClient } from "@/shared/api/queryClient";

/**
 * Imported Datasets for the Mapping panel's model tests, imported the way a drop imports them
 * (`importGraphFiles`): the made-up toy bike's two files, the Graphify sample, and small files
 * made up in a test. A test registers the connectors first (`import "@/entities/query/lib/connectors"`),
 * as main.tsx does at boot; only tests may value-import that barrel.
 */

/** Empty stores and Scene, before each test. */
export const resetImports = (): void => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
  useSceneSessionStore.getState().showScene();
};

const importDropped = async (files: readonly { name: string; text: string }[]): Promise<ImportedDataset> => {
  const [imported] = await importGraphFiles(files);
  return getImportedDataset(imported!.sourceId)!;
};

/** The toy bike's liaison graph and metadata, dropped together: 6 Part and 4 Part group. */
export const importBike = (): Promise<ImportedDataset> =>
  importDropped([asDroppedFile(bikeLiaison()), asDroppedFile(bikeMetadata())]);

/** The toy bike's full export and metadata: each part at the export's `center_world`, the metadata's `center` filling in. */
export const importFullBike = (): Promise<ImportedDataset> =>
  importDropped([asDroppedFile(bikeFullLiaison()), asDroppedFile(bikeMetadata())]);

/** The toy bike's liaison graph alone: 6 nodes without a kind. */
export const importBikeLiaison = (): Promise<ImportedDataset> => importDropped([asDroppedFile(bikeLiaison())]);


/** Graphify's sample: code, concept, rationale and document nodes, and nine relations. */
export const importGraphify = (): Promise<ImportedDataset> =>
  importDropped([{ name: "graph.json", text: GRAPHIFY_TEXT }]);

/** A made-up node-link file. */
export const importJson = (name: string, json: unknown): Promise<ImportedDataset> =>
  importDropped([{ name, text: JSON.stringify(json) }]);

/** The Dataset read again with a corrected Mapping, as the panel does it. */
export const reread = async (dataset: ImportedDataset, mapping: Mapping): Promise<ImportedDataset> => {
  const result = await rereadImportedDataset(dataset.id, { mapping });
  if (!result.ok) throw new Error(result.message);
  return getImportedDataset(dataset.id)!;
};
