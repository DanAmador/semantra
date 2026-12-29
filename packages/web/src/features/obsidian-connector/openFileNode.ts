import { OBSIDIAN_COPY } from "./obsidianCopy";
import { readVaultBundle } from "./obsidianDataset";
import { ensureVaultPermission, readVaultFiles, recallVault, type FileSource } from "./vaultDirectory";
import { embeddableNotes } from "./vaultEmbedding";
import { fileSourceOf } from "./vaultFileSources";

import { isImportedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import { rememberTermDocs, termDocAt } from "@/entities/query/lib/importedConnector/termDocs";
import type { ImportableFile } from "@/entities/query/model/connector";
import { fillMessage } from "@/features/datasets/drawer/datasetsCopy";
import { importerFor, importOpenedFile } from "@/features/datasets/model/importGraph";
import { jobRuntime } from "@/shared/jobs/jobRuntime";
import { errorMessage } from "@/shared/lib/errors";

/**
 * Expand on a file node of a folder's Dataset (065): the file is read from where the folder's walk
 * kept it (`vaultFileSources.ts`), or after a reload, which forgets that, through the folder remembered
 * for Refresh, and imported as its own Dataset under its node (`importOpenedFile`), as a drop of that file would be. A liaison graph is read with its metadata beside it. A file that no
 * mapping reads leaves its node as it was, and says why. It runs as an app-level `import` job named after the file
 * (070), so the Scene's jobs popup shows it from the click and says how it went. Registered as the `imported`
 * connector's file opener by `registerObsidianConnector`.
 */

const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const folderOf = (path: string): string => path.slice(0, Math.max(path.lastIndexOf("/"), 0));

/** The name before its last two dots (`engine` for `engine.liaison.json`), or null for a name with fewer. */
const modelStem = (name: string): string | null => {
  const parts = name.split(".");
  return parts.length >= 3 ? parts.slice(0, -2).join(".") : null;
};

/**
 * Files beside it that may describe one model with it: in the same folder, with the same name before
 * the last two dots (`engine.metadata.json` beside `engine.liaison.json`), read by the same importer.
 * Whether they do is the importer's call.
 */
const siblingPaths = (datasetId: string, path: string): string[] => {
  const stem = modelStem(nameOf(path));
  if (stem === null) return [];
  const importer = importerFor(path);
  return (readVaultBundle(datasetId)?.nodes ?? [])
    .filter(
      (node) =>
        node.kind === "file" &&
        node.path !== path &&
        folderOf(node.path) === folderOf(path) &&
        modelStem(nameOf(node.path)) === stem &&
        importerFor(node.path) === importer,
    )
    .map((node) => node.path);
};

type Read = { file: ImportableFile } | { missing: true } | { notAllowed: true };

/** Reads a kept source: a File as the drop gave it, or a handle once reading it is allowed. */
const readSource = async (path: string, source: FileSource | undefined): Promise<Read> => {
  if (!source) return { missing: true };
  try {
    let file: File;
    if ("getFile" in source) {
      if (!(await ensureVaultPermission(source))) return { notAllowed: true };
      file = await source.getFile();
    } else {
      file = source;
    }
    return { file: { name: nameOf(path), text: await file.text(), bytes: file.size } };
  } catch {
    // Moved, deleted, or a handle gone stale since the walk: this session has the file no more.
    return { missing: true };
  }
};

/** The file at a vault-relative path below a folder, by name, one folder at a time. Rejects when it is not there. */
const fileHandleIn = async (folder: FileSystemDirectoryHandle, path: string): Promise<FileSystemFileHandle> => {
  const segments = path.split("/");
  let directory = folder;
  for (const name of segments.slice(0, -1)) directory = await directory.getDirectoryHandle(name);
  return directory.getFileHandle(segments.at(-1)!);
};

/**
 * Reads the Dataset's file: from where this session kept it, else from the folder remembered for the Dataset
 * (`recallVault`), which a reload keeps, once reading it is allowed again (asked for on this click, the gesture it
 * needs). A folder dropped where the browser gives no handle, or picked as plain files, is remembered nowhere.
 */
const readFileOf = async (datasetId: string, path: string): Promise<Read> => {
  const kept = fileSourceOf(datasetId, path);
  if (kept) return readSource(path, kept);
  const folder = await recallVault(datasetId);
  if (!folder) return { missing: true };
  let file: FileSystemFileHandle;
  try {
    if (!(await ensureVaultPermission(folder))) return { notAllowed: true };
    file = await fileHandleIn(folder, path);
  } catch {
    // Moved, deleted, or a handle the browser can no longer resolve.
    return { missing: true };
  }
  return readSource(path, file);
};

/** The text of the Dataset's note at `path`, or null when it cannot be read (Ask reads the notes it answers from). */
export const readNoteText = async ({ datasetId, path }: { datasetId: string; path: string }): Promise<string | null> => {
  if (!readVaultBundle(datasetId)) return null;
  const read = await readFileOf(datasetId, path);
  return "file" in read ? (read.file.text ?? null) : null;
};

/**
 * Has the vault's words in memory for Ask's search. Importing or refreshing puts them there; a reload
 * forgets them, so the first question after one reads the remembered folder again, which may ask the
 * person to allow it (the question is the gesture that takes). Vectors are not made here.
 */
export const haveVaultTexts = async (datasetId: string): Promise<void> => {
  const bundle = readVaultBundle(datasetId);
  if (!bundle) return;
  const isKnown = bundle.nodes.some((node) => typeof node.path === "string" && termDocAt(node.path) !== undefined);
  if (isKnown) return;
  const folder = await recallVault(datasetId);
  if (!folder || !(await ensureVaultPermission(folder))) return;
  const { files } = await readVaultFiles(folder);
  rememberTermDocs(embeddableNotes(bundle, files));
};

export const openFileNode = async (at: { datasetId: string; path: string }): Promise<void> => {
  const { datasetId, path } = at;
  if (!isImportedDatasetId(datasetId)) return;
  const job = jobRuntime.start({ kind: "import", label: nameOf(path) });
  const failed = (error: string) => jobRuntime.finish(job, { status: "failed", error });
  const read = await readFileOf(datasetId, path);
  if ("missing" in read) {
    failed(OBSIDIAN_COPY.openNoSource);
    return;
  }
  if ("notAllowed" in read) {
    failed(fillMessage(OBSIDIAN_COPY.openNeedsPermission, { name: nameOf(path) }));
    return;
  }
  // A sibling that cannot be read is left out: the file is then read alone.
  const siblings: { path: string; file: ImportableFile }[] = [];
  for (const siblingPath of siblingPaths(datasetId, path)) {
    const sibling = await readFileOf(datasetId, siblingPath);
    if ("file" in sibling) siblings.push({ path: siblingPath, file: sibling.file });
  }
  try {
    const opened = await importOpenedFile([read.file, ...siblings.map((sibling) => sibling.file)], {
      datasetId,
      path,
      ...(siblings.length > 0 ? { with: siblings.map((sibling) => sibling.path) } : {}),
    });
    jobRuntime.finish(job, { status: "succeeded", count: { datasetsCount: 1, nodesCount: opened.nodeCount } });
  } catch (error) {
    failed(errorMessage(error, "The file could not be opened."));
  }
};
