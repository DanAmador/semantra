import type { Blueprint } from "@semantra/core";

import { sceneBlueprintOf } from "./sceneBlueprint";

import { useGraphStore } from "@/entities/brain/store";
import {
  getImportedDataset,
  useImportedDatasetStore,
} from "@/entities/query/lib/importedConnector/datasetStore";

/**
 * A Dataset's Blueprint (#118): its kinds, relations, what connects to what, and each
 * relation's character. The import infers it and keeps it on the Dataset (a dropped RDF file of
 * classes and properties only keeps the Blueprint the file declares, 161); a re-import or a
 * restore re-parses the file and so recomputes it. A Dataset that keeps none (a live one, such as
 * Wikidata) has the Blueprint of what the Scene holds of it (`sceneBlueprint.ts`), growing with
 * each fetch. Undefined when the Dataset is neither loaded in this session nor in the Scene.
 *
 * The one door for reading it, by the Dataset's Scene source id (an imported Dataset's id is
 * its source id).
 */
export const getDatasetBlueprint = (datasetId: string): Blueprint | undefined => {
  const kept = getImportedDataset(datasetId)?.blueprint;
  if (kept) return kept;
  const { brain, sourceIndex } = useGraphStore.getState();
  return sceneBlueprintOf(brain, sourceIndex, datasetId);
};

/** {@link getDatasetBlueprint}, re-rendering when the Dataset is imported, replaced or removed, or a fetch lands. */
export const useDatasetBlueprint = (datasetId: string | null | undefined): Blueprint | undefined => {
  const kept = useImportedDatasetStore((state) => (datasetId ? state.datasets.get(datasetId)?.blueprint : undefined));
  const brain = useGraphStore((state) => state.brain);
  const sourceIndex = useGraphStore((state) => state.sourceIndex);
  if (!datasetId) return undefined;
  return kept ?? sceneBlueprintOf(brain, sourceIndex, datasetId);
};
