import { GITHUB_READY_MAPPING, type GitHubBundle } from "@semantra/core";

import { allImportedDatasets, getImportedDataset } from "@/entities/query/lib/importedConnector/datasetStore";
import { onImported } from "@/features/datasets/drawer/AddDataZone";
import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { importGraphFile } from "@/features/datasets/model/importGraph";
import { rereadImportedDataset } from "@/features/datasets/model/rereadDataset";

/**
 * A GitHub repository as a Dataset: its bundle is one file read with the GitHub Ready mapping
 * through the same import as a drop, so Blueprint, Hierarchy, Data tab and Save come with it.
 * Fetching again (Refresh, Load older, a pull request's commits) replaces that file and reads the
 * Dataset again in place: same id, same Queries.
 */

export const githubDatasetName = (fullName: string): string => `GitHub · ${fullName}`;

const fullNameOf = (bundle: GitHubBundle): string => {
  const fullName = bundle.repository[0]?.name;
  if (!fullName) throw new Error("This GitHub bundle does not say which repository it came from.");
  return fullName;
};

/** `owner-repo.github.json` */
const fileNameOf = (bundle: GitHubBundle): string => `${fullNameOf(bundle).replace("/", "-")}.github.json`;

export const isGithubDataset = (datasetId: string): boolean =>
  getImportedDataset(datasetId)?.readWith?.id === GITHUB_READY_MAPPING.id;

/** The bundle a GitHub Dataset was read from, as it is now. */
export const readGithubBundle = (datasetId: string): GitHubBundle | undefined =>
  isGithubDataset(datasetId) ? (getImportedDataset(datasetId)?.files[0]?.json as GitHubBundle | undefined) : undefined;

/** The GitHub Dataset of this session that holds the same repository, if there is one. */
const datasetOfRepository = (repositoryId: string): string | undefined =>
  allImportedDatasets().find(
    (dataset) => isGithubDataset(dataset.id) && readGithubBundle(dataset.id)?.repository[0]?.id === repositoryId,
  )?.id;

/** Read the Dataset again from a new bundle, in place. Throws with the read's message when it fails. */
export const replaceGithubBundle = async (datasetId: string, bundle: GitHubBundle): Promise<void> => {
  const result = await rereadImportedDataset(datasetId, {
    replaceFiles: [{ name: fileNameOf(bundle), json: bundle }],
  });
  if (!result.ok) throw new Error(result.message);
};

/**
 * Import a bundle as a Dataset and show it, as a drop does; its id. A repository already a Dataset
 * in this session is read again in place instead, so connecting it twice keeps one Dataset.
 */
export const importGithubBundle = async (bundle: GitHubBundle): Promise<string> => {
  const fullName = fullNameOf(bundle);
  const existing = datasetOfRepository(bundle.repository[0]!.id);
  if (existing) {
    await replaceGithubBundle(existing, bundle);
    useDatasetsDrawerStore.getState().revealDatasets([existing]);
    return existing;
  }
  const imported = await importGraphFile(
    {
      name: fileNameOf(bundle),
      text: JSON.stringify(bundle),
      datasetName: githubDatasetName(fullName),
    },
    { readWith: GITHUB_READY_MAPPING.id },
  );
  onImported([imported]);
  return imported.sourceId;
};
