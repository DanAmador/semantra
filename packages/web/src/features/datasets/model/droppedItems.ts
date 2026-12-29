import { BOOKMARKS_NAME, isBookmarksPath, skipsFolder } from "@semantra/core";

import { fillMessage } from "@/features/datasets/drawer/datasetsCopy";
import { gitignoreOf } from "@/features/obsidian-connector/gitignore";
import { OBSIDIAN_COPY } from "@/features/obsidian-connector/obsidianCopy";
import { byCharacterCode, gitignoreText, readPickedFiles } from "@/features/obsidian-connector/vaultDirectory";
import type { VaultSource } from "@/features/obsidian-connector/vaultSync";

/**
 * A dropped folder: named at once, read when the import asks (`read`). Walking an entry tree reads every note
 * through the browser's slow entry API, so it runs inside the import, under its status, and a folder that cannot
 * be read fails there, said beside the rest of the drop.
 */
export interface DroppedFolder {
  name: string;
  read: () => Promise<VaultSource>;
}

/** One thing let go on the app: a file, or a folder to import as a vault. */
export type DroppedThing = { kind: "file"; file: File } | { kind: "folder"; folder: DroppedFolder };

/**
 * What the browser offers beyond the standard item: `getAsFileSystemHandle` (Chromium) is a promise of the
 * handle the item stands for, a directory handle for a folder, which Refresh can keep; `webkitGetAsEntry` is the
 * older entry tree, in every browser with drag and drop of folders.
 */
interface DroppedItem {
  kind: string;
  getAsFile(): File | null;
  getAsFileSystemHandle?(): Promise<FileSystemHandle | null>;
  webkitGetAsEntry?(): FileSystemEntry | null;
}

/** An item as captured inside the drop event: the browser empties the list once the handler returns. */
interface Captured {
  handle: Promise<FileSystemHandle | null> | null;
  entry: FileSystemEntry | null;
  file: File | null;
}

const capture = (item: DroppedItem): Captured => ({
  handle: item.getAsFileSystemHandle?.() ?? null,
  entry: item.webkitGetAsEntry?.() ?? null,
  file: item.getAsFile(),
});

/** Every entry in a directory: `readEntries` hands them over in batches and says it is done with an empty one. */
const entriesOf = async (directory: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> => {
  const reader = directory.createReader();
  const all: FileSystemEntry[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((done, fail) => reader.readEntries(done, fail));
    if (batch.length === 0) return all;
    all.push(...batch);
  }
};

/** What the walk of one dropped folder gathers: each file's path, what it could not read, and what it left out. */
interface Walked {
  paths: Map<File, string>;
  unreadable: string[];
  /** Whether the root `.gitignore` ignores a vault-relative path. */
  ignores: (path: string, isDirectory: boolean) => boolean;
  /** The folders the `.gitignore` ignores, which the walk did not enter (`readPickedFiles` never sees them to count). */
  ignored: number;
}

/**
 * Walks the entries of a directory below the dropped root, recording each file with the path `<root>/<path below
 * it>`. `File.webkitRelativePath` is read-only, so the paths are kept in a map that `readPickedFiles` is given a
 * `pathOf` for. The walk applies the folder rules before it descends, so `.git`, `node_modules` and a folder the
 * root `.gitignore` ignores are never read through the browser's slow entry API (`readPickedFiles` applies every
 * rule again, which stays its to decide). A file or a folder the browser cannot open is named in `unreadable`, a
 * folder with a trailing slash, as the handle walk names it.
 */
const walk = async (
  entry: FileSystemEntry,
  path: string,
  root: string,
  into: Walked,
  bookmarksOnly = false,
): Promise<void> => {
  if (bookmarksOnly && entry.name !== BOOKMARKS_NAME) return;
  if (entry.isDirectory) {
    let onlyBookmarks = false;
    if (skipsFolder(entry.name)) {
      // The one thing read from a folder the rules skip: Obsidian's bookmarks.
      if (!isBookmarksPath(`${path}/${BOOKMARKS_NAME}`)) return;
      onlyBookmarks = true;
    } else if (into.ignores(path, true)) {
      into.ignored++;
      return;
    }
    try {
      const children = await entriesOf(entry as FileSystemDirectoryEntry);
      await Promise.all(children.map((child) => walk(child, `${path}/${child.name}`, root, into, onlyBookmarks)));
    } catch {
      // Bookmarks are optional: a hidden folder that will not list is not a miss to report.
      if (!onlyBookmarks) into.unreadable.push(`${path}/`);
    }
    return;
  }
  // A hidden file is never read, but the root .gitignore and the bookmarks file are.
  if (entry.name.startsWith(".") && path !== ".gitignore" && !isBookmarksPath(path)) return;
  try {
    const file = await new Promise<File>((done, fail) => (entry as FileSystemFileEntry).file(done, fail));
    into.paths.set(file, `${root}/${path}`);
  } catch {
    into.unreadable.push(path);
  }
};

/** The dropped root lists nothing at all: there is no vault to report on, so the folder's import fails, naming it. */
const rootEntriesOf = async (directory: FileSystemEntry): Promise<FileSystemEntry[]> => {
  try {
    return await entriesOf(directory as FileSystemDirectoryEntry);
  } catch (error) {
    throw new Error(fillMessage(OBSIDIAN_COPY.droppedUnreadable, { name: directory.name }), { cause: error });
  }
};

const folderOfEntry = async (directory: FileSystemEntry): Promise<VaultSource> => {
  const root = directory.name;
  const children = await rootEntriesOf(directory);
  const gitignore = children.find((child) => child.isFile && child.name === ".gitignore");
  const text = gitignore
    ? await new Promise<File>((done, fail) => (gitignore as FileSystemFileEntry).file(done, fail)).then(gitignoreText, () => "")
    : "";
  const walked: Walked = { paths: new Map(), unreadable: [], ignores: gitignoreOf(text), ignored: 0 };
  await Promise.all(children.map((child) => walk(child, child.name, root, walked)));
  const picked = await readPickedFiles([...walked.paths.keys()], (file) => walked.paths.get(file)!);
  return {
    picked: {
      ...picked,
      // An empty folder has no file to name it from; the refusal should still say which folder it was.
      name: picked.name || root,
      unreadable: [...picked.unreadable, ...walked.unreadable].sort(byCharacterCode),
      ignored: picked.ignored + walked.ignored,
    },
  };
};

const resolve = async ({ handle, entry, file }: Captured): Promise<DroppedThing | null> => {
  // A handle that cannot be had (not Chromium, or refused) is the entry's case, as no handle at all is.
  const found = await handle?.catch(() => null);
  if (found?.kind === "directory") {
    const source = { handle: found as FileSystemDirectoryHandle };
    return { kind: "folder", folder: { name: found.name, read: () => Promise.resolve(source) } };
  }
  if (!found && entry?.isDirectory) return { kind: "folder", folder: { name: entry.name, read: () => folderOfEntry(entry) } };
  return file ? { kind: "file", file } : null;
};

/**
 * What a drop holds, in the order it was let go: files, and folders to import as vaults. Every item is captured
 * before the first await, since the list is empty once the event is over. A folder is its directory handle where
 * the browser gives one (Refresh can then keep it), else its entry tree, walked when the import reads it into the
 * files a folder pick would give, which `readPickedFiles` reads as a vault named for the folder. Never rejects:
 * a folder that cannot be read rejects its own `read`.
 */
export const readDropped = async (items: DataTransferItemList): Promise<DroppedThing[]> => {
  const captured = Array.from(items as unknown as ArrayLike<DroppedItem>)
    .filter((item) => item.kind === "file")
    .map(capture);
  const things = await Promise.all(captured.map(resolve));
  return things.filter((thing) => thing !== null);
};

const splitDropped = (things: readonly DroppedThing[]): Dropped => ({
  files: things.flatMap((thing) => (thing.kind === "file" ? [thing.file] : [])),
  folders: things.flatMap((thing) => (thing.kind === "folder" ? [thing.folder] : [])),
});

/** A drop's files and its folders, apart. */
export interface Dropped {
  files: File[];
  folders: DroppedFolder[];
}

/**
 * Hands `deliver` what a drop's `DataTransfer` holds. Called inside the drop event, since its items and files are
 * gone after it. Where the browser lists no items its files are all there is, delivered at once; otherwise the
 * items are resolved first (`readDropped`: a handle is asked for, no folder is walked yet) and `deliver` is called
 * when they are.
 */
export const readDrop = (transfer: DataTransfer | null, deliver: (dropped: Dropped) => void): void => {
  if (!transfer) return;
  const items = transfer.items;
  if (!items || items.length === 0) {
    deliver({ files: Array.from(transfer.files ?? []), folders: [] });
    return;
  }
  void readDropped(items).then((things) => deliver(splitDropped(things)));
};
