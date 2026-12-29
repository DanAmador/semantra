import { promises as fsp, type Dirent, type Stats } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

import { BOOKMARKS_NAME, CONFIG_FOLDER_FILES, isNoteFile, MAX_DEPTH, MAX_NOTE_BYTES, readVault, skipsFolder, type VaultBundle, type VaultFile } from "@semantra/core";

/**
 * The vault folder, read with `node:fs` the way the browser's handle walk reads it (core's `walkRules`
 * are the one set of rules), and handed to `readVault` as `VaultFile`s with `/` separators. Symlinks are
 * followed, as Obsidian does; a loop is stopped by the real paths of the folders above (a folder that is
 * its own ancestor) and by `MAX_DEPTH`. A file or folder that cannot be read, and a note past `MAX_NOTE_BYTES`, are named in
 * `unreadable` and the walk goes on.
 */

/** Plain character-code order. `localeCompare` would order the same vault differently per machine. */
const byCharacterCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export interface VaultRead {
  files: VaultFile[];
  /** Paths of files the walk could not read or that are too large, and folders it could not list or went too deep for (those end in a slash). */
  unreadable: string[];
}

/** The hidden folders right in `folder`; none when it cannot be listed. */
const hiddenFoldersOf = async (folder: string): Promise<string[]> => {
  const entries = await fsp.readdir(folder, { withFileTypes: true }).catch((): Dirent[] => []);
  return entries.filter((entry) => entry.name.startsWith(".") && !entry.isFile()).map((entry) => entry.name).sort(byCharacterCode);
};

const isFile = async (path: string): Promise<boolean> => (await fsp.stat(path).catch(() => null))?.isFile() ?? false;

/** Whether `folder` holds Obsidian's settings folder, known by its files since its name can be changed. */
const isVaultRoot = async (folder: string): Promise<boolean> => {
  for (const name of await hiddenFoldersOf(folder))
    for (const file of CONFIG_FOLDER_FILES) if (await isFile(join(folder, name, file))) return true;
  return false;
};

/**
 * The vault a path belongs to: the nearest folder at or above `start` that holds Obsidian's settings folder, so a
 * subfolder given to `--vault` does not grow an index of its own. Without one, `start` itself.
 */
export const findVaultRoot = async (start: string): Promise<string> => {
  const origin = resolve(start);
  for (let folder = origin; ; folder = dirname(folder)) {
    if (await isVaultRoot(folder)) return folder;
    if (dirname(folder) === folder) return origin;
  }
};

const READ_AT_ONCE = 64;

/** Runs `work` over the items, at most `limit` at a time. */
const inBatches = async <T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> => {
  for (let start = 0; start < items.length; start += limit) await Promise.all(items.slice(start, start + limit).map(work));
};

/** Every `.md` and `.canvas` under the folder, and the bookmarks file, with the dotfolders and the trash left out. */
export const readVaultFiles = async (root: string): Promise<VaultRead> => {
  const found: { path: string; file: string }[] = [];
  const unreadable: string[] = [];

  const toVaultPath = (file: string): string => relative(root, file).split(sep).join("/");

  const walk = async (folder: string, depth: number, above: ReadonlySet<string>): Promise<void> => {
    let real: string;
    try {
      real = await fsp.realpath(folder);
    } catch {
      unreadable.push(`${toVaultPath(folder)}/`);
      return;
    }
    // A folder that is its own ancestor (a symlink back up the tree) would never end: it is not walked again.
    if (above.has(real)) return;
    const chain = new Set(above).add(real);
    let entries: Dirent[];
    try {
      entries = await fsp.readdir(folder, { withFileTypes: true });
    } catch {
      unreadable.push(`${toVaultPath(folder)}/`);
      return;
    }
    entries.sort((a, b) => byCharacterCode(a.name, b.name));
    for (const entry of entries) {
      const path = join(folder, entry.name);
      let directory = entry.isDirectory();
      let regular = entry.isFile();
      if (entry.isSymbolicLink()) {
        try {
          const target: Stats = await fsp.stat(path);
          directory = target.isDirectory();
          regular = target.isFile();
        } catch {
          // A broken link holds nothing: it is neither a folder nor a note.
          continue;
        }
      }
      if (directory) {
        if (skipsFolder(entry.name)) continue;
        if (depth >= MAX_DEPTH) {
          unreadable.push(`${toVaultPath(path)}/`);
          continue;
        }
        await walk(path, depth + 1, chain);
      } else if (regular && isNoteFile(entry.name)) {
        found.push({ path: toVaultPath(path), file: path });
      }
    }
  };
  await walk(root, 0, new Set());
  // The one file read out of a dotfolder: Obsidian's bookmarks.
  for (const name of await hiddenFoldersOf(root)) {
    const file = join(root, name, BOOKMARKS_NAME);
    if (await isFile(file)) found.push({ path: `${name}/${BOOKMARKS_NAME}`, file });
  }

  const files: VaultFile[] = [];
  await inBatches(found, READ_AT_ONCE, async ({ path, file }) => {
    try {
      const stat = await fsp.stat(file);
      if (stat.size > MAX_NOTE_BYTES) {
        unreadable.push(path);
        return;
      }
      files.push({ path, text: await fsp.readFile(file, "utf8"), modified: stat.mtimeMs, size: stat.size });
    } catch {
      unreadable.push(path);
    }
  });
  files.sort((a, b) => byCharacterCode(a.path, b.path));
  unreadable.sort(byCharacterCode);
  return { files, unreadable };
};

/** The vault as every verb reads it: the files the walk found, and the one bundle `readVault` makes of them. */
export interface VaultSnapshot extends VaultRead {
  bundle: VaultBundle;
}

/**
 * The walk and `readVault`, in one call: the graph verbs (`links`, `tag`) answer from the bundle, `related`
 * names its note in it, and the index refresh embeds the notes of it. The bundle is named for the folder unless told otherwise.
 */
export const readSnapshot = async (root: string, name: string = basename(root)): Promise<VaultSnapshot> => {
  const read = await readVaultFiles(root);
  return { ...read, bundle: readVault(name, read.files) };
};
