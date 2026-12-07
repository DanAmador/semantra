import type { SupabaseClient } from "@supabase/supabase-js";

import { readImportedDatasetAgainOffThread } from "@/entities/query/lib/importedConnector";
import { isProofMapDataset, type ImportedDataset, type OpenedFrom } from "@/entities/query/lib/importedConnector/datasetGraph";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { isImportedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import type { SizedGraphFile } from "@/entities/query/lib/importedConnector/readTasks";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { SHARED_FILES_BUCKET, storeFileText, type StoredDataset } from "@/features/saved-workspaces/datasetFileStorage";
import { forPublicCopy } from "@/features/scene/sharing/publicCopy";

/**
 * The imported Datasets a Save or a Share carries along (#219): every attached source that is an
 * imported Dataset in this session. Their files go to Storage; the doc only names them.
 */
export const importedDatasetsInScene = (): ImportedDataset[] =>
  Array.from(useSceneDataSourceStore.getState().attachedSources.values())
    .map((source) => getImportedDataset(source.sourceId))
    .filter((dataset): dataset is ImportedDataset => dataset !== undefined);

/** Where an opened file was opened from (065), as a row keeps it: plain strings. */
const storedOpenedFrom = (openedFrom: OpenedFrom): NonNullable<StoredDataset["openedFrom"]> => ({
  datasetId: openedFrom.datasetId,
  path: openedFrom.path,
  ...(openedFrom.with ? { with: [...openedFrom.with] } : {}),
});

/** A stored Dataset's tie to a folder's file node, when it has a well-formed one; else it is read back untied. */
const openedFromOf = (entry: StoredDataset): OpenedFrom | undefined => {
  const tie = entry.openedFrom;
  if (!tie || !isImportedDatasetId(tie.datasetId) || typeof tie.path !== "string") return undefined;
  const files = Array.isArray(tie.with) ? tie.with.filter((path): path is string => typeof path === "string") : [];
  return { datasetId: tie.datasetId, path: tie.path, ...(files.length > 0 ? { with: files } : {}) };
};

/**
 * Uploads each Dataset's files (those already stored are skipped) and says how to read them back.
 * The public bucket gets each file's public copy (`forPublicCopy`: a vault without its note
 * vectors, plugin spec §13), whoever calls this; the private bucket gets the files as they are.
 */
export const storeDatasetCopies = async (
  client: SupabaseClient,
  bucket: string,
  userId: string,
  datasets: readonly ImportedDataset[] = importedDatasetsInScene(),
): Promise<StoredDataset[]> => {
  const copyOf = bucket === SHARED_FILES_BUCKET ? forPublicCopy : (json: unknown) => json;
  const stored: StoredDataset[] = [];
  for (const dataset of datasets) {
    // A Lean proof map stays a local file (#268): up to 230 MB, never written out as a copy.
    if (isProofMapDataset(dataset)) continue;
    const files = [];
    for (const file of dataset.files) {
      const path = await storeFileText(client, bucket, userId, dataset.id, JSON.stringify(copyOf(file.json)));
      files.push(file.bytes === undefined ? { name: file.name, path } : { name: file.name, path, bytes: file.bytes });
    }
    stored.push({
      id: dataset.id,
      name: dataset.name,
      fileMapping: dataset.fileMapping,
      readWith: dataset.readWith,
      ...(dataset.readFresh ? { readFresh: true as const } : {}),
      files,
      ...(dataset.openedFrom ? { openedFrom: storedOpenedFrom(dataset.openedFrom) } : {}),
    });
  }
  return stored;
};

/**
 * Reads stored Datasets back into this session, before the doc's queries re-run: each under its
 * own id and with its own Mapping, so a corrected or stacked Dataset comes back as it was saved
 * and every query that names it finds it. A Dataset already here is left as it is. One that can't
 * be read back stays missing: restore skips its queries and says so, as for any missing source.
 */
export const restoreDatasetCopies = async (
  stored: readonly StoredDataset[],
  readText: (path: string) => Promise<string>,
): Promise<void> => {
  for (const entry of stored) {
    if (getImportedDataset(entry.id)) continue;
    try {
      const files: SizedGraphFile[] = [];
      for (const file of entry.files) {
        const json: unknown = JSON.parse(await readText(file.path));
        files.push(file.bytes === undefined ? { name: file.name, json } : { name: file.name, json, bytes: file.bytes });
      }
      // A re-read in place reads only the Dataset's id, name, readWith and where it was opened from.
      const openedFrom = openedFromOf(entry);
      const shell = { id: entry.id, name: entry.name, readWith: entry.readWith, ...(openedFrom ? { openedFrom } : {}) } as ImportedDataset;
      const dataset = await readImportedDatasetAgainOffThread(
        shell,
        files,
        entry.fileMapping,
        entry.readWith,
        entry.readFresh === true,
      );
      useImportedDatasetStore.getState().add(dataset);
    } catch (error) {
      console.debug("[dataset-copies] could not read back", entry.name, error);
    }
  }
};
