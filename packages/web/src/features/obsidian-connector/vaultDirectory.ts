import {
  BOOKMARKS_NAME,
  isBookmarksPath,
  isNoteFile,
  MAX_DEPTH,
  MAX_NOTE_BYTES,
  skipsFolder,
  type VaultEntry,
  type VaultFile,
} from "@semantra/core";
import { createStore, del, delMany, entries, get, getMany, set, setMany, type UseStore } from "idb-keyval";

import { gitignoreOf } from "./gitignore";

import { idbAvailable } from "@/shared/api/idbAvailable";

/**
 * The vault folder: picking it, walking it, and keeping its handle so Refresh need not ask again
 * (the spec's section 7). A handle is kept per Dataset in IndexedDB, which is the only store that
 * can hold one. Where the browser has no File System Access API the pane falls back to a plain
 * folder pick and no handle is kept, so Refresh is not offered.
 *
 * The app only ever reads the vault. The folder is picked with `mode: "read"`, permission is only
 * ever asked for in `"read"`, and nothing here writes a file through a handle.
 */

type DirectoryPicker = (options?: { mode?: "read" | "readwrite" }) => Promise<FileSystemDirectoryHandle>;

export const vaultPickingSupported = (): boolean =>
  typeof window !== "undefined" && "showDirectoryPicker" in window;

/**
 * Asks the user for the vault folder. Rejects with an `AbortError` when they cancel, which the
 * pane treats as "nothing happened", not as a failure.
 */
export const pickVault = (): Promise<FileSystemDirectoryHandle> =>
  (window as unknown as { showDirectoryPicker: DirectoryPicker }).showDirectoryPicker({ mode: "read" });

/**
 * Where a listed file can be read from later: the handle a folder walk found it by, or the File a plain
 * pick or a drop gave. Kept in memory only (`vaultFileSources`), since a File cannot be stored.
 */
export type FileSource = File | FileSystemFileHandle;

/**
 * The most files a walk lists as nodes. A folder past it (a repository with its build output) is cut,
 * and the cut is counted, so it is never silent. Notes are not counted and never cut.
 */
export const MAX_FILE_NODES = 10_000;

export interface VaultRead {
  files: VaultFile[];
  /** Every other visible file, not read: its path, size and time. At most `MAX_FILE_NODES`, in character-code order. */
  entries: VaultEntry[];
  /** How many files past `MAX_FILE_NODES` were left out. */
  cut: number;
  /**
   * How many folders and files that are not notes the root `.gitignore` left out: an ignored folder counts once,
   * since it is not entered, and a note is never left out by it.
   */
  ignored: number;
  /** Where each entry's file can be read from, by its vault-relative path. */
  sources: Map<string, FileSource>;
  /**
   * Paths of markdown, Canvas, bookmarks and other files the browser would not hand over, and folders it would not list or
   * that were too deep to walk (those end in a slash).
   */
  unreadable: string[];
}

/** Plain character-code order. `localeCompare` would order the same vault differently per machine. */
export const byCharacterCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The skip rules (core's `walkRules`) are one set for every reader, so the handle walk, the plain-pick
 * reader and the CLI's `node:fs` walk can never disagree about what a vault holds (a vault read every
 * way must come out the same). A folder is skipped when it is hidden or is one that never holds notes;
 * a file is read only when it is a visible `.md` note or a `.canvas` file (Obsidian's Canvas, which the
 * bundle holds as a node with its cards).
 */

/**
 * The files that are not notes, as a walk finds them: kept unless the root `.gitignore` ignores them or
 * the cap is reached. Both readers use it, so the rules are one rule. Nothing is read: an entry is a
 * path, a size and a time. A hidden file (`.DS_Store`) is left out as a hidden note is. What the
 * `.gitignore` left out is counted, a folder once however often it is asked about.
 */
const fileLister = (gitignore: string) => {
  const ignored = gitignoreOf(gitignore);
  const listed: VaultEntry[] = [];
  const sources = new Map<string, FileSource>();
  const ignoredFolders = new Set<string>();
  let ignoredFiles = 0;
  let cut = 0;
  return {
    /** Whether the root `.gitignore` ignores this folder, which a walk then does not enter at all. */
    ignoresFolder: (path: string): boolean => {
      if (!ignored(path, true)) return false;
      ignoredFolders.add(path);
      return true;
    },
    /** Whether this file is to be listed; a file left out for the `.gitignore` or the cap is counted. */
    wants: (path: string): boolean => {
      if (ignored(path, false)) {
        ignoredFiles++;
        return false;
      }
      if (listed.length >= MAX_FILE_NODES) {
        cut++;
        return false;
      }
      return true;
    },
    add: (path: string, file: File, source: FileSource): void => {
      listed.push({ path, size: file.size, modified: file.lastModified });
      sources.set(path, source);
    },
    /** The listing in character-code order, whatever order the browser walked in. */
    done: (): Pick<VaultRead, "entries" | "cut" | "ignored" | "sources"> => {
      listed.sort((a, b) => byCharacterCode(a.path, b.path));
      const kept = new Map(listed.map(({ path }) => [path, sources.get(path)!]));
      return { entries: listed, cut, ignored: ignoredFolders.size + ignoredFiles, sources: kept };
    },
  };
};

/** The text of a `.gitignore`, or none when it is too large or will not read: ignoring nothing is the safe miss. */
export const gitignoreText = async (file: File): Promise<string> => {
  try {
    return file.size > MAX_NOTE_BYTES ? "" : await file.text();
  } catch {
    return "";
  }
};

/**
 * One note's file as a `VaultFile`, or `null` when it is too large to read (`MAX_NOTE_BYTES`). Both
 * readers call this, so the size rule is one rule. The size is checked before `text()`, so a huge
 * file is never read into memory at all.
 */
const readNote = async (path: string, file: File): Promise<VaultFile | null> =>
  file.size > MAX_NOTE_BYTES ? null : { path, text: await file.text(), modified: file.lastModified, size: file.size };

/**
 * The bookmarks file in a hidden folder at the vault's root (Obsidian's settings folder, whatever its
 * name), or `null` when it holds none (or the browser will not hand it over: bookmarks are optional, so
 * a miss is not an error). Read only, like the rest. A file too large is named in `unreadable` by the
 * caller, as a note is.
 */
const readBookmarksFile = async (folder: FileSystemDirectoryHandle): Promise<File | null> => {
  try {
    return await (await folder.getFileHandle(BOOKMARKS_NAME)).getFile();
  } catch {
    return null;
  }
};

/** The root's `.gitignore`, or none. */
const readGitignore = async (root: FileSystemDirectoryHandle): Promise<string> => {
  try {
    return await gitignoreText(await (await root.getFileHandle(".gitignore")).getFile());
  } catch {
    return "";
  }
};

/**
 * Every `.md` and `.canvas` under the folder, read, with the dotfolders, the trash and hidden files left out, and
 * every other visible file listed as an entry (never read), less what the root `.gitignore` ignores and what is
 * past `MAX_FILE_NODES`. A folder the `.gitignore` ignores is not entered at all; a note in any other folder is
 * always read, whatever file pattern matches it. A file or a subfolder the browser will not hand over is named in `unreadable` and the walk
 * goes on; only a root that cannot be listed at all throws, since then there is nothing to report on.
 */
export const readVaultFiles = async (handle: FileSystemDirectoryHandle): Promise<VaultRead> => {
  const files: VaultFile[] = [];
  const unreadable: string[] = [];
  const lister = fileLister(await readGitignore(handle));
  const hidden: FileSystemDirectoryHandle[] = [];
  const walk = async (directory: FileSystemDirectoryHandle, prefix: string, depth: number): Promise<void> => {
    for await (const entry of (directory as unknown as { values: () => AsyncIterable<FileSystemHandle> }).values()) {
      const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.kind === "directory") {
        if (isBookmarksPath(`${path}/${BOOKMARKS_NAME}`)) hidden.push(entry as FileSystemDirectoryHandle);
        if (skipsFolder(entry.name) || lister.ignoresFolder(path)) continue;
        if (depth >= MAX_DEPTH) {
          unreadable.push(`${path}/`);
          continue;
        }
        try {
          await walk(entry as FileSystemDirectoryHandle, path, depth + 1);
        } catch {
          unreadable.push(`${path}/`);
        }
        continue;
      }
      if (!isNoteFile(entry.name)) {
        if (entry.name.startsWith(".") || !lister.wants(path)) continue;
        try {
          lister.add(path, await (entry as FileSystemFileHandle).getFile(), entry as FileSystemFileHandle);
        } catch {
          unreadable.push(path);
        }
        continue;
      }
      try {
        const note = await readNote(path, await (entry as FileSystemFileHandle).getFile());
        if (note) files.push(note);
        else unreadable.push(path);
      } catch {
        unreadable.push(path);
      }
    }
  };
  await walk(handle, "", 0);
  for (const folder of hidden) {
    const bookmarks = await readBookmarksFile(folder);
    if (!bookmarks) continue;
    const path = `${folder.name}/${BOOKMARKS_NAME}`;
    try {
      const note = await readNote(path, bookmarks);
      if (note) files.push(note);
      else unreadable.push(path);
    } catch {
      unreadable.push(path);
    }
  }
  files.sort((a, b) => byCharacterCode(a.path, b.path));
  unreadable.sort(byCharacterCode);
  return { files, unreadable, ...lister.done() };
};

/** Whether a folder on the way down to a file (its `folders`, from the top) is skipped by the rules or ignored. */
const leftOut = (folders: readonly string[], ignoresFolder: (path: string) => boolean): boolean =>
  folders.some((name, at) => skipsFolder(name) || ignoresFolder(folders.slice(0, at + 1).join("/")));

/** A vault read from a plain folder pick: its files, and its name, which is the picked folder's. */
export interface PickedVault extends VaultRead {
  name: string;
}

/**
 * The fallback where the browser has no File System Access API (Safari, Firefox), and what a folder drop hands
 * over: the files a `<input type="file" webkitdirectory>` gives, read the way the handle walk reads a vault.
 * Each File's path (`pathOf`, by default its `webkitRelativePath`, else its name) is "<vault>/<path>"; the first
 * segment is the vault's name and the rest its vault-relative path. A list with no folder segment at all (a flat
 * pick of files) names the vault "vault", never "": the name is the Dataset's and the bundle file's. No handle
 * exists, so nothing can be remembered for Refresh. `pathOf` is there because `webkitRelativePath` is read-only,
 * so a caller that walked a dropped tree gives the paths it knows.
 *
 * The browser lists every file in the tree flat, including those inside `.obsidian` and
 * `node_modules`, so the folder rules are applied to each file's ancestors here, from the top down as
 * the handle walk meets them: a folder the rules skip goes uncounted, and the first one the `.gitignore`
 * ignores is the one counted. There is no depth limit: a flat list cannot loop the way a symlinked
 * folder can.
 */
export const readPickedFiles = async (
  files: readonly File[],
  pathOf: (file: File) => string = (file) => file.webkitRelativePath || file.name,
): Promise<PickedVault> => {
  const read: VaultFile[] = [];
  const unreadable: string[] = [];
  let name = "";
  const located = files.map((file) => {
    const segments = pathOf(file).split("/");
    if (segments.length > 1) {
      // Every file of one pick shares the folder's name; the first is as good as any.
      if (name === "") name = segments[0]!;
      segments.shift();
    }
    return { file, segments };
  });
  const gitignore = located.find(({ segments }) => segments.length === 1 && segments[0] === ".gitignore");
  const lister = fileLister(gitignore ? await gitignoreText(gitignore.file) : "");
  for (const { file, segments } of located) {
    const fileName = segments.pop()!;
    const path = [...segments, fileName].join("/");
    if (!isBookmarksPath(path)) {
      if (leftOut(segments, lister.ignoresFolder)) continue;
      if (!isNoteFile(fileName)) {
        if (!fileName.startsWith(".") && lister.wants(path)) lister.add(path, file, file);
        continue;
      }
    }
    try {
      const note = await readNote(path, file);
      if (note) read.push(note);
      else unreadable.push(path);
    } catch {
      unreadable.push(path);
    }
  }
  read.sort((a, b) => byCharacterCode(a.path, b.path));
  unreadable.sort(byCharacterCode);
  // An empty list is no vault at all, so it keeps no name; files with no folder are one called "vault".
  return { name: name === "" && files.length > 0 ? "vault" : name, files: read, unreadable, ...lister.done() };
};

/**
 * Handles and vectors live in their own IndexedDB database so clearing them never touches anything
 * else. The store is made on first use, not at import: `createStore` can throw in a private window.
 * A handle is kept per Dataset (`handle:<datasetId>`); a vector per note's content
 * (`vector:<model>|<dtype>|<hash>`, see `EmbeddableNote.key`), shared by every Dataset and session.
 *
 * One rule for the whole module: writes report, reads degrade.
 * - Missing IndexedDB (tests, some private windows) is not a failure: remembering quietly does
 *   nothing and recalling answers "nothing remembered", so the pane simply does not offer Refresh.
 * - A genuine write failure (quota, `DataCloneError`, a failed open) REJECTS from `rememberVault`,
 *   `rememberVectors`, `pruneVectors` and `forgetVault`. Only the caller knows what to tell the
 *   person, so it is theirs to catch.
 * - A failed read genuinely means "nothing remembered", so `recallVault` and `recallVectors`
 *   degrade to `null` / nothing found on any failure and never reject.
 */
let store: UseStore | null = null;
const resolveStore = (): UseStore => (store ??= createStore("semantra-vaults", "vaults"));

const handleKey = (datasetId: string): string => `handle:${datasetId}`;
const VECTOR = "vector:";
const vectorKey = (key: string): string => `${VECTOR}${key}`;

const DAY = 24 * 60 * 60 * 1000;
/** A vector no sync has used for this long is deleted: it belongs to a note edited or gone. */
export const VECTOR_MAX_AGE = 30 * DAY;
/**
 * A vector used by a sync is written again (its `at` moved to now) only when it is older than
 * this, so the prune spares it without a sync rewriting every vector of the vault each time.
 */
export const VECTOR_TOUCH_AGE = DAY;

/** One kept vector: the note's int8-base64 vector, and when a sync last wrote or used it (epoch ms). */
interface KeptVector {
  v: string;
  at: number;
}

const isKeptVector = (value: unknown): value is KeptVector =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as KeptVector).v === "string" &&
  typeof (value as KeptVector).at === "number";

/**
 * Remembers the folder for a Dataset so Refresh need not ask again. A quiet no-op without
 * IndexedDB; rejects when the browser fails to keep the handle (the caller decides what to say).
 */
export const rememberVault = async (datasetId: string, handle: FileSystemDirectoryHandle): Promise<void> => {
  if (!idbAvailable()) return;
  await set(handleKey(datasetId), handle, resolveStore());
};

/** The folder kept for the Dataset, or `null` when none was kept, IndexedDB is missing or the read failed. Never rejects. */
export const recallVault = async (datasetId: string): Promise<FileSystemDirectoryHandle | null> => {
  if (!idbAvailable()) return null;
  try {
    return (await get<FileSystemDirectoryHandle>(handleKey(datasetId), resolveStore())) ?? null;
  } catch {
    return null;
  }
};

/**
 * Forgets the folder kept for a Dataset that is gone, so its handle does not outlive it. A quiet
 * no-op without IndexedDB; rejects on a genuine failure, like every write here.
 */
export const forgetVault = async (datasetId: string): Promise<void> => {
  if (!idbAvailable()) return;
  await del(handleKey(datasetId), resolveStore());
};

/** What `recallVectors` found. */
export interface RecalledVectors {
  /** The vectors kept for the keys asked for, by key. */
  vectors: Map<string, string>;
  /**
   * The keys found whose `at` is older than `VECTOR_TOUCH_AGE`: a sync that uses them writes them
   * again (`rememberVectors`), so a note that is still there is never pruned.
   */
  stale: Set<string>;
}

/**
 * The vectors kept for these notes' keys. Nothing found when none were kept, IndexedDB is missing
 * or the read failed. Never rejects.
 */
export const recallVectors = async (keys: readonly string[], now = Date.now()): Promise<RecalledVectors> => {
  const found: RecalledVectors = { vectors: new Map(), stale: new Set() };
  if (!idbAvailable() || keys.length === 0) return found;
  try {
    const kept = await getMany<unknown>(keys.map(vectorKey), resolveStore());
    kept.forEach((entry, index) => {
      if (!isKeptVector(entry)) return;
      const key = keys[index];
      found.vectors.set(key, entry.v);
      if (now - entry.at > VECTOR_TOUCH_AGE) found.stale.add(key);
    });
    return found;
  } catch {
    return { vectors: new Map(), stale: new Set() };
  }
};

/**
 * Keeps these vectors, by key, as used `now`. Merges with what is kept: other vaults and Datasets
 * share the store, so nothing is replaced wholesale; what no sync uses any more is `pruneVectors`'.
 * A quiet no-op without IndexedDB or with nothing to keep; rejects on a genuine write failure.
 */
export const rememberVectors = async (vectors: Readonly<Record<string, string>>, now = Date.now()): Promise<void> => {
  const kept = Object.entries(vectors);
  if (!idbAvailable() || kept.length === 0) return;
  await setMany(
    kept.map(([key, v]): [string, KeptVector] => [vectorKey(key), { v, at: now }]),
    resolveStore(),
  );
};

/**
 * Deletes every vector no sync has written or used for `VECTOR_MAX_AGE`. Run after each sync that
 * succeeded, so the store grows only by what the last month of vaults held. Handles are never
 * touched. A quiet no-op without IndexedDB; rejects on a genuine failure.
 */
export const pruneVectors = async (now = Date.now()): Promise<void> => {
  if (!idbAvailable()) return;
  const old = (await entries<IDBValidKey, unknown>(resolveStore()))
    .filter(([key, value]) => typeof key === "string" && key.startsWith(VECTOR) && (!isKeptVector(value) || now - value.at > VECTOR_MAX_AGE))
    .map(([key]) => key);
  if (old.length > 0) await delMany(old, resolveStore());
};

/**
 * Deletes every vector this cache holds, whatever its age. A host that keeps the shared vector index file
 * (`.semantra/`, ticket 031) calls it once: the old note-vector keys cannot fill the passage vectors, so they
 * serve nothing there and are dropped (ruling R4 of ticket 026: no migration). The browser edition keeps its
 * cache and never calls it. Handles are never touched. A quiet no-op without IndexedDB; rejects on a genuine failure.
 */
export const forgetVectorCache = async (): Promise<void> => {
  if (!idbAvailable()) return;
  const all = (await entries<IDBValidKey, unknown>(resolveStore()))
    .filter(([key]) => typeof key === "string" && key.startsWith(VECTOR))
    .map(([key]) => key);
  if (all.length > 0) await delMany(all, resolveStore());
};

/**
 * Whether the handle (the vault's folder, or a file in it) may still be read. A reload drops the grant,
 * so the re-grant is asked for on the click that needs it (Refresh, or Expand on a file), which is the
 * user gesture it needs. Never on load.
 */
export const ensureVaultPermission = async (handle: FileSystemHandle): Promise<boolean> => {
  const permissions = handle as unknown as {
    queryPermission: (options: { mode: string }) => Promise<PermissionState>;
    requestPermission: (options: { mode: string }) => Promise<PermissionState>;
  };
  if ((await permissions.queryPermission({ mode: "read" })) === "granted") return true;
  return (await permissions.requestPermission({ mode: "read" })) === "granted";
};
