import { mappingFieldRoles } from "@semantra/core";

import type { DatasetVocabulary } from "./groupingVocabulary";

import type { ImportedDataset } from "@/entities/query/lib/importedConnector/datasetGraph";
import { getImportedDataset } from "@/entities/query/lib/importedConnector/datasetStore";

/**
 * What an imported Dataset's Mapping says the Grouping keys are (#144): the fields the Mapping
 * panel groups by on any kind, and which relations its Blueprint reads as containment. A
 * correction re-reads the Dataset into a new object, so the cache never goes stale.
 */
const cache = new WeakMap<ImportedDataset, DatasetVocabulary>();

export const datasetVocabulary = (dataset: ImportedDataset): DatasetVocabulary => {
  const cached = cache.get(dataset);
  if (cached) return cached;
  const groupFields = new Set<string>();
  for (const roles of Object.values(mappingFieldRoles(dataset.fileMapping, dataset.blueprint))) {
    for (const [field, role] of Object.entries(roles)) if (role === "group") groupFields.add(field);
  }
  const containment = new Map(
    dataset.blueprint.relations.map((relation) => [relation.name, relation.character === "containment"] as const)
  );
  const vocabulary: DatasetVocabulary = { groupFields, containment };
  cache.set(dataset, vocabulary);
  return vocabulary;
};

/** The vocabulary of the imported Dataset a node's source id names; undefined for live data. */
export const importedDatasetVocabulary = (sourceId: string): DatasetVocabulary | undefined => {
  const dataset = getImportedDataset(sourceId);
  return dataset ? datasetVocabulary(dataset) : undefined;
};
