import type { FileSource } from "./vaultDirectory";

/**
 * Where each listed file of a vault Dataset can be read from, by the Dataset and the file's vault-relative path.
 * In memory only, for this session: a dropped File cannot be stored, and a handle is kept per Dataset by
 * `rememberVault`. Replaced whole by each import or Refresh, so a file the folder no longer holds is gone,
 * and forgotten with the Dataset (`forgetVaultsWhenRemoved`).
 */
const sourcesOf = new Map<string, ReadonlyMap<string, FileSource>>();

/** Keeps the sources of a Dataset's listed files, in place of any kept before. */
export const keepFileSources = (datasetId: string, sources: ReadonlyMap<string, FileSource>): void => {
  sourcesOf.set(datasetId, sources);
};

/** Where the Dataset's file at `path` can be read from, or `undefined` when none was kept (a reload loses them). */
export const fileSourceOf = (datasetId: string, path: string): FileSource | undefined =>
  sourcesOf.get(datasetId)?.get(path);

/** Drops every source kept for a Dataset that is gone. */
export const forgetFileSources = (datasetId: string): void => {
  sourcesOf.delete(datasetId);
};
