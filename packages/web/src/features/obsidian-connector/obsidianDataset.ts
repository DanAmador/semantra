import { OBSIDIAN_READY_MAPPING, type VaultBundle } from "@semantra/core";

import { forgetVault, recallVault } from "./vaultDirectory";
import { forgetFileSources } from "./vaultFileSources";

import { useGraphStore } from "@/entities/brain/store";
import { registerTiedSources } from "@/entities/query/command/beforeDetach";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { importedConnector } from "@/entities/query/lib/importedConnector";
import type { ImportedDataset } from "@/entities/query/lib/importedConnector/datasetGraph";
import {
  allImportedDatasets,
  getImportedDataset,
  useImportedDatasetStore,
} from "@/entities/query/lib/importedConnector/datasetStore";
import { importedSceneId } from "@/entities/query/lib/importedConnector/identity";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { importGraphFile, openImportedSource } from "@/features/datasets/model/importGraph";
import { rereadImportedDataset } from "@/features/datasets/model/rereadDataset";
import { announceImported } from "@/features/datasets/ui/announceImported";
import { dropFold } from "@/features/interaction/lib/collapseNode";

/**
 * An Obsidian vault as a Dataset: its bundle is one file read with the Obsidian Ready mapping
 * through the same import a drop takes, so Blueprint, Hierarchy, the Data tab and Save come with
 * it. Reading the vault again (Refresh) replaces that file and reads the Dataset again in place:
 * same id, same Queries. This is `githubDataset.ts` with a folder where it has a fetch.
 */

export const vaultDatasetName = (name: string): string => `Vault · ${name}`;

/**
 * `<vault>.vault.json`. A vault's name is whatever its folder is called, which a file name is not
 * free to carry: a separator or a reserved character would make a path of it, and a name of nothing
 * (or only dots) would leave no stem. Those become `-`, and a name left empty becomes `vault`. The
 * Dataset's own name is separate (`vaultDatasetName`) and keeps the folder's name as it is.
 */
const fileNameOf = (bundle: VaultBundle): string => {
  const stem = bundle.vault.name
    // eslint-disable-next-line no-control-regex -- control characters are exactly what a file name must not carry
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-")
    .trim();
  return `${/^\.*$/.test(stem) ? "vault" : stem}.vault.json`;
};

export const isObsidianDataset = (datasetId: string): boolean =>
  getImportedDataset(datasetId)?.readWith?.id === OBSIDIAN_READY_MAPPING.id;

/**
 * Is an Obsidian vault among this session's imported Datasets? Then a share asks first (plugin spec
 * §13). Every imported Dataset, not only the Scene's: asking once too often costs a tick.
 */
export const hasVaultDataset = (): boolean => allImportedDatasets().some((dataset) => isObsidianDataset(dataset.id));

const isVaultBundle = (json: unknown): json is VaultBundle =>
  typeof json === "object" && json !== null && (json as { vault?: { format?: unknown } }).vault?.format === "vault";

/** The bundle a vault Dataset was read from, as it is now. Nothing when the Dataset holds no vault. */
export const readVaultBundle = (datasetId: string): VaultBundle | undefined => {
  if (!isObsidianDataset(datasetId)) return undefined;
  return getImportedDataset(datasetId)
    ?.files.map((file) => file.json)
    .find(isVaultBundle);
};

/**
 * Whether this Dataset was read from the very folder picked now. `isSameEntry` is the platform's
 * answer to "is this the same directory": a vault's name is not, since two vaults can both be
 * called "Second Brain" (one nested inside the other, on the owner's machine), and a name match
 * would read one over the other. A folder remembered for the Dataset that cannot be recalled, or
 * compared (a stale handle), is not known to be the same, so it is not.
 */
const isRememberedFolder = async (datasetId: string, handle: FileSystemDirectoryHandle): Promise<boolean> => {
  try {
    const remembered = await recallVault(datasetId);
    if (!remembered) return false;
    // `isSameEntry` is in the File System spec; this TypeScript's DOM lib may not type it.
    return await (remembered as unknown as { isSameEntry: (other: FileSystemHandle) => Promise<boolean> }).isSameEntry(
      handle,
    );
  } catch {
    return false;
  }
};

/** The vault Dataset of this session whose remembered folder is `handle`, if there is one. */
const datasetOfFolder = async (handle: FileSystemDirectoryHandle): Promise<string | undefined> => {
  for (const dataset of allImportedDatasets()) {
    if (isObsidianDataset(dataset.id) && (await isRememberedFolder(dataset.id, handle))) return dataset.id;
  }
  return undefined;
};

/**
 * Forgets the remembered folder, and the sources of the listed files, of every vault Dataset that leaves the
 * imported-dataset store, so a handle never outlives its Dataset (nothing is lost: the Dataset it was for is
 * gone). A re-read replaces a Dataset under the same id, which is not a removal, so a Refresh keeps its handle.
 * A failed forget is dropped: it only leaves a handle no Dataset will ask for. Returns the unsubscribe.
 */
export const forgetVaultsWhenRemoved = (): (() => void) =>
  useImportedDatasetStore.subscribe((state, previous) => {
    if (state.datasets === previous.datasets) return;
    for (const [id, dataset] of previous.datasets) {
      if (!state.datasets.has(id) && dataset.readWith?.id === OBSIDIAN_READY_MAPPING.id) {
        forgetFileSources(id);
        void forgetVault(id).catch(() => undefined);
      }
    }
  });

/** The Datasets opened from a folder's file nodes (065). */
const openedFilesOf = (folderDatasetId: string): ImportedDataset[] =>
  allImportedDatasets().filter((dataset) => dataset.openedFrom?.datasetId === folderDatasetId);

/** The paths of the files a vault Dataset lists, as its bundle has them now. */
const filePathsOf = (dataset: ImportedDataset): Set<string> =>
  new Set(
    (dataset.files.map((file) => file.json).find(isVaultBundle)?.nodes ?? [])
      .filter((node) => node.kind === "file")
      .map((node) => node.path),
  );

/** Closes a Dataset opened under a folder's file node: out of the Scene, then out of the session, so the node offers Expand again. */
const closeOpenedFile = async (datasetId: string): Promise<void> => {
  if (useSceneDataSourceStore.getState().attachedSources.has(datasetId)) {
    await runQueryCommand({ family: "structural", kind: "detach", sourceId: datasetId });
  }
  useImportedDatasetStore.getState().remove(datasetId);
};

const closeSoon = (datasetId: string): void => {
  closeOpenedFile(datasetId).catch((error: unknown) => console.warn("[obsidian] could not close an opened file", datasetId, error));
};

/**
 * Files opened from a folder's file nodes (065) live and leave with it. They leave the Scene with the
 * folder, in the same pass and first, since their bridges would keep its file node in the brain
 * (`removeSource` keeps a node that still has links); a detach keeps them in the session (093), so
 * undoing it brings the folder and its files back together. They close when the folder's Dataset leaves
 * the session, and on a Refresh the ones whose file the folder no longer holds close; a file still
 * there is not read again. Whichever way an opened file leaves the session, a fold of its file node goes
 * too (`dropFold`). Returns the undo.
 */
export const closeOpenedFilesWithTheirFolder = (): (() => void) => {
  const stopDetach = registerTiedSources((sourceId) => openedFilesOf(sourceId).map((opened) => opened.id));
  const stopStore = useImportedDatasetStore.subscribe((state, previous) => {
    if (state.datasets === previous.datasets) return;
    for (const [id, before] of previous.datasets) {
      // An opened file gone from the session takes the fold of its file node with it (067).
      if (before.openedFrom && !state.datasets.has(id)) {
        dropFold(useGraphStore.getState().brain, importedSceneId(before.openedFrom.datasetId, before.openedFrom.path));
      }
      const now = state.datasets.get(id);
      if (now === before || before.readWith?.id !== OBSIDIAN_READY_MAPPING.id) continue;
      const opened = openedFilesOf(id);
      if (opened.length === 0) continue;
      // Gone: every file opened from it closes. Read again (a Refresh): those whose file is gone.
      const paths = now ? filePathsOf(now) : new Set<string>();
      for (const file of opened) if (!paths.has(file.openedFrom!.path)) closeSoon(file.id);
    }
  });
  return () => {
    stopDetach();
    stopStore();
  };
};

/** Read the Dataset again from a new bundle, in place. Throws with the read's message when it fails. */
export const replaceVaultBundle = async (datasetId: string, bundle: VaultBundle): Promise<void> => {
  const result = await rereadImportedDataset(datasetId, {
    replaceFiles: [{ name: fileNameOf(bundle), json: bundle }],
  });
  if (!result.ok) throw new Error(result.message);
};

/**
 * Import a bundle as a Dataset and show it, as a drop does; its id. A vault is the same vault when
 * it is the same FOLDER, never when it merely has the same name: with the `handle` of the folder
 * picked, a Dataset whose remembered folder is that one is read again in place, so picking it twice
 * keeps one Dataset (and puts it back in the Scene, if it was removed from it). With no handle (the plain-picker fallback has none) or no such Dataset, this
 * is a new Dataset. Remembering the new Dataset's handle is the caller's job, once it has the id.
 *
 * `reveal: false` shows no Panel for the import (the Obsidian plugin's first view reveals none,
 * plugin spec R30): neither the Datasets Panel for an existing Dataset nor `onImported` for a new one.
 * `load: false` puts a new Dataset in the Scene with nothing drawn (the plugin's first view): a big
 * vault drawn whole on open is slow, so the person picks what to see.
 */
export const importVaultBundle = async (
  bundle: VaultBundle,
  handle?: FileSystemDirectoryHandle,
  options: { reveal?: boolean; load?: boolean } = {},
): Promise<string> => {
  const existing = handle ? await datasetOfFolder(handle) : undefined;
  if (existing) {
    await replaceVaultBundle(existing, bundle);
    // Removed from the Scene since (093): a detach leaves the Dataset in the session, and picking the same folder
    // again brings it back. Not grouped again: the line that grouped it stayed.
    if (!useSceneDataSourceStore.getState().attachedSources.has(existing)) {
      await openImportedSource(
        { sourceId: existing, sourceName: getImportedDataset(existing)?.name ?? bundle.vault.name, connectorId: importedConnector.id },
        false,
      );
    }
    if (options.reveal !== false) useDatasetsDrawerStore.getState().revealDatasets([existing]);
    return existing;
  }
  const imported = await importGraphFile(
    {
      name: fileNameOf(bundle),
      text: JSON.stringify(bundle),
      datasetName: vaultDatasetName(bundle.vault.name),
    },
    { readWith: OBSIDIAN_READY_MAPPING.id },
    { load: options.load },
  );
  if (options.reveal !== false) {
    // What the Datasets drawer's `onImported` does, inline: importing `AddDataZone` here closed an import loop.
    announceImported([imported]);
    useDatasetsDrawerStore.getState().revealDatasets([imported.sourceId]);
  }
  return imported.sourceId;
};
