import { readVault, type VaultBundle, type VaultEntry, type VaultFile } from "@semantra/core";

import { importVaultBundle, replaceVaultBundle } from "./obsidianDataset";
import {
  byCharacterCode,
  ensureVaultPermission,
  pruneVectors,
  readVaultFiles,
  recallVault,
  recallVectors,
  rememberVault,
  rememberVectors,
  type PickedVault,
  type VaultRead,
} from "./vaultDirectory";
import { embeddableNotes, embedVault, vectorsByKey } from "./vaultEmbedding";
import { keepFileSources } from "./vaultFileSources";

import { rememberTermDocs } from "@/entities/query/lib/importedConnector/termDocs";

/**
 * Bringing a vault in, and Refresh: the two operations the pane calls (the spec's section 7), so
 * the pane holds words and buttons and no data logic. Each composes the reader (`vaultDirectory`),
 * the embed pass (`vaultEmbedding`) and the Dataset (`obsidianDataset`) in the one order that keeps
 * the spec's promises:
 *
 * - The app never writes to the vault; only IndexedDB and the Dataset are written.
 * - A vault with no notes and no files is refused before anything is imported or replaced, so an emptied or
 *   moved vault never blanks the Dataset it was read into. A folder of files and no notes is a vault.
 * - A model that will not load imports the structure without meaning (`embedVault` gives `null`).
 * - Every bring-in and every Refresh reads the vector cache for every note first and writes back
 *   what it embedded: vectors are kept by the content of the note, not by Dataset, so a vault
 *   embedded once is not embedded again in a new session, a new Dataset or after a rename.
 * - Remembering the folder is a convenience for Refresh, never a condition of the import: if
 *   IndexedDB fails after the Dataset exists, the import stands and the result says it was not kept.
 */

export type VaultSource = { handle: FileSystemDirectoryHandle } | { picked: PickedVault };

export interface VaultSyncOptions {
  signal?: AbortSignal;
  /** The embed pass's progress, passed straight through. */
  onProgress?: (done: number, total: number) => void;
}

export interface BringInOptions extends VaultSyncOptions {
  /**
   * The Dataset this pick is FOR: read the picked folder into it in place (same id, same Queries)
   * instead of matching the folder or importing a new one. This is "Pick the vault again" on a
   * Dataset that Refresh could not read: not remembered here, moved, or emptied. Without it, a new
   * pick of a moved folder is not the same entry as the stale handle, and would make a second
   * Dataset while the person's Queries stayed on the stale one.
   */
  into?: string;
}

/** Whether the vault was kept for Refresh: saved, failed to save, or never keepable (a plain pick). */
export type VaultKept = "saved" | "failed" | "not-kept";

/**
 * What a `kept: "failed"` lost: the folder itself (so the next Refresh asks to pick it again) or
 * only the vectors (so the next Refresh works the meaning out again). They are two writes, and the
 * pane says different things for each; `kept` alone cannot tell them apart. A plain pick keeps no
 * folder, so its result is always `"not-kept"`, and a failed vectors write there is not reported:
 * it costs only the next pick's embedding, and that browser has no Refresh to promise anything of.
 */
export type VaultLost = "folder" | "meaning";

export interface VaultSynced {
  kind: "done";
  datasetId: string;
  /** The vault's name, for the pane's words. */
  name: string;
  notes: number;
  /** The files that are not notes, as nodes of their own (`kind: "file"`); absent when there are none. */
  files?: number;
  /** Files past the cap that were left out of the walk (`MAX_FILE_NODES`), 0 when none were. */
  cut: number;
  /** Folders and files that are not notes the folder's root `.gitignore` left out (`VaultRead.ignored`), 0 when none were. */
  ignored: number;
  /** Links between notes: every relation but folder containment (`contains`) and tags (`tagged`). */
  links: number;
  /** Files AND folders (folders end in "/") that could not be read, plus notes that failed to parse, sorted. */
  unreadable: string[];
  /** Whether the Dataset stores meaning (an embedding was made or kept). */
  meaning: boolean;
  kept: VaultKept;
  /** Present only when `kept` is "failed": which write failed. */
  lost?: VaultLost;
}

export type VaultRefresh = VaultSynced | { kind: "needs-pick" } | { kind: "needs-permission" };

/**
 * A folder with no notes and no files in it: refused before anything is imported or replaced. Importing an empty
 * bundle would instead fail with the confusing "does not have the shape Obsidian reads", because it
 * has no nodes. (The owner's nested "Second Brain/Second Brain" has no `.md` files in it at all.)
 */
export class VaultHasNoNotes extends Error {
  constructor(readonly vault: string) {
    super(`No notes were found in ${vault || "that folder"}.`);
    this.name = "VaultHasNoNotes";
  }
}

/**
 * The folder itself could not be listed, which is what a moved, renamed or deleted vault looks
 * like to Refresh (the spec's section 9). It names the folder so the pane can offer to pick it again;
 * the Dataset keeps the bundle it has, since nothing was replaced.
 */
export class VaultUnreachable extends Error {
  constructor(
    readonly vault: string,
    cause: unknown,
  ) {
    super(`${vault || "That folder"} could not be read. It may have been moved or deleted.`, { cause });
    this.name = "VaultUnreachable";
  }
}

/**
 * Whether the remembered folder may still be read. A permission call that throws (a handle the
 * browser can no longer resolve) is the same case as a folder that cannot be listed: the vault is
 * unreachable, so the pane offers to pick it again rather than showing a bare error.
 */
const mayRead = async (handle: FileSystemDirectoryHandle): Promise<boolean> => {
  try {
    return await ensureVaultPermission(handle);
  } catch (error) {
    throw new VaultUnreachable(handle.name, error);
  }
};

const readFolder = async (handle: FileSystemDirectoryHandle): Promise<VaultRead> => {
  try {
    return await readVaultFiles(handle);
  } catch (error) {
    throw new VaultUnreachable(handle.name, error);
  }
};

/** The bundle for files already read, refused when it holds no readable note and lists no file. */
const bundleOf = (name: string, files: readonly VaultFile[], entries: readonly VaultEntry[]): VaultBundle => {
  const bundle = readVault(name, files, entries);
  if (bundle.vault.notes === 0 && (bundle.vault.files ?? 0) === 0) throw new VaultHasNoNotes(name);
  return bundle;
};

/**
 * Everything that could not be read: what the walk could not hand over, and notes that were
 * handed over but did not parse. A path can appear in both lists only by accident; it is named once.
 */
const unreadableOf = (read: readonly string[], bundle: VaultBundle): string[] =>
  [...new Set([...read, ...(bundle.vault.skipped ?? [])])].sort(byCharacterCode);

/** Remembering is best effort: the Dataset already exists, so a failure is reported, not thrown. */
const keep = async (remember: () => Promise<unknown>): Promise<VaultKept> => {
  try {
    await remember();
    return "saved";
  } catch {
    return "failed";
  }
};

const withMeaning = (bundle: VaultBundle, embedding: VaultBundle["embedding"] | null): VaultBundle =>
  embedding ? { ...bundle, embedding } : bundle;

/** The relations that are not links between notes: a folder holding a note, a note to a tag, a Canvas holding a card. */
const NOT_NOTE_LINKS = new Set(["contains", "tagged", "on_canvas"]);

/**
 * The embed pass over the vector cache: every note's vector is looked up first, the rest embedded.
 * `keep` writes back what this run embedded, and what it used whose `at` is old enough for the
 * prune to reach (`VECTOR_TOUCH_AGE`), and nothing else, so an unchanged vault writes nothing.
 * It rejects when the write fails; the prune after it is best effort, since a failed prune only
 * leaves old vectors for the next one.
 */
const embedWithCache = async (
  bundle: VaultBundle,
  files: readonly VaultFile[],
  options: VaultSyncOptions,
): Promise<{ embedding: VaultBundle["embedding"] | null; keep: () => Promise<void> }> => {
  const now = Date.now();
  const notes = embeddableNotes(bundle, files);
  rememberTermDocs(notes);
  const recalled = await recallVectors(
    notes.map((note) => note.key),
    now,
  );
  const embedding = await embedVault(notes, { signal: options.signal, onProgress: options.onProgress, cached: recalled.vectors });
  const rememberUsed = async () => {
    if (embedding) {
      const used = vectorsByKey(embedding, notes);
      const fresh = Object.fromEntries(
        Object.entries(used).filter(([key]) => !recalled.vectors.has(key) || recalled.stale.has(key)),
      );
      await rememberVectors(fresh, now);
    }
    await pruneVectors(now).catch(() => undefined);
  };
  return { embedding, keep: rememberUsed };
};

const syncedOf = (
  datasetId: string,
  bundle: VaultBundle,
  unreadable: readonly string[],
  { cut, ignored }: Pick<VaultRead, "cut" | "ignored">,
  meaning: boolean,
  kept: VaultKept,
  lost?: VaultLost,
): VaultSynced => ({
  kind: "done",
  datasetId,
  name: bundle.vault.name,
  notes: bundle.vault.notes,
  ...(bundle.vault.files ? { files: bundle.vault.files } : {}),
  cut,
  ignored,
  links: bundle.links.filter((link) => !NOT_NOTE_LINKS.has(link.relation)).length,
  unreadable: unreadableOf(unreadable, bundle),
  meaning,
  kept,
  ...(kept === "failed" && lost ? { lost } : {}),
});

/**
 * Remembers a picked folder for the Dataset, then the vectors the run used, the folder first: a
 * failed folder write stops there, since the next Refresh will ask for the folder again anyway.
 * Which write failed is reported.
 */
const keepFolder = async (
  datasetId: string,
  handle: FileSystemDirectoryHandle,
  vectors: () => Promise<void>,
): Promise<{ kept: VaultKept; lost?: VaultLost }> => {
  if ((await keep(() => rememberVault(datasetId, handle))) === "failed") return { kept: "failed", lost: "folder" };
  if ((await keep(vectors)) === "failed") return { kept: "failed", lost: "meaning" };
  return { kept: "saved" };
};

/**
 * Reads the vault, works out what its notes are about, and makes it a Dataset. With a `handle` the
 * folder is remembered for Refresh after EVERY import, including one that re-read an existing
 * Dataset in place: `importVaultBundle` matches a folder to a Dataset by its remembered handle, so
 * a handle not kept for the returned id would never match when the folder is picked again.
 *
 * With `into`, the folder is read into that Dataset in place and matched to nothing: the person
 * said which Dataset the pick is for. A plain pick into a Dataset replaces it and remembers nothing,
 * as any plain pick. A folder with no notes is refused before anything is replaced, as always.
 *
 * An abort rejects before the import. Once the Dataset exists an abort that arrives is too late to
 * matter, and the folder is still remembered so that the Dataset it made can be matched again.
 */
export const bringInVault = async (source: VaultSource, options: BringInOptions = {}): Promise<VaultSynced> => {
  const { signal, onProgress, into } = options;
  signal?.throwIfAborted();
  const handle = "handle" in source ? source.handle : undefined;
  const read: VaultRead & { name: string } =
    "picked" in source ? source.picked : { ...(await readFolder(source.handle)), name: source.handle.name };
  signal?.throwIfAborted();
  const bundle = bundleOf(read.name, read.files, read.entries);
  // Every note whose text was embedded before, in any Dataset or session, keeps that vector.
  const { embedding, keep: keepVectors } = await embedWithCache(bundle, read.files, { signal, onProgress });
  signal?.throwIfAborted();
  const meant = withMeaning(bundle, embedding);
  let datasetId: string;
  if (into === undefined) {
    datasetId = await importVaultBundle(meant, handle);
  } else {
    await replaceVaultBundle(into, meant);
    datasetId = into;
  }
  keepFileSources(datasetId, read.sources);
  let kept: { kept: VaultKept; lost?: VaultLost };
  if (handle) {
    kept = await keepFolder(datasetId, handle, keepVectors);
  } else {
    // A plain pick keeps no folder; its vectors are still kept, so the next pick embeds nothing.
    await keepVectors().catch(() => undefined);
    kept = { kept: "not-kept" };
  }
  return syncedOf(datasetId, bundle, read.unreadable, read, embedding !== null, kept.kept, kept.lost);
};

/**
 * Reads the remembered folder again and replaces the Dataset in place: same id, same Queries. Notes
 * that have not changed keep their cached vectors, so only the edited ones are embedded. The
 * permission check is here, not on load, because the pane calls this from the Refresh click, which
 * is the user gesture a re-grant needs. A vault with no notes, or a folder that cannot be listed,
 * rejects without touching the Dataset.
 */
export const refreshVault = async (datasetId: string, options: VaultSyncOptions = {}): Promise<VaultRefresh> => {
  const { signal, onProgress } = options;
  signal?.throwIfAborted();
  const handle = await recallVault(datasetId);
  if (!handle) return { kind: "needs-pick" };
  if (!(await mayRead(handle))) return { kind: "needs-permission" };
  const read = await readFolder(handle);
  signal?.throwIfAborted();
  const bundle = bundleOf(handle.name, read.files, read.entries);
  const { embedding, keep: keepVectors } = await embedWithCache(bundle, read.files, { signal, onProgress });
  signal?.throwIfAborted();
  await replaceVaultBundle(datasetId, withMeaning(bundle, embedding));
  keepFileSources(datasetId, read.sources);
  // The handle was remembered when the Dataset was brought in. Only the vectors have changed.
  const kept = await keep(keepVectors);
  return syncedOf(datasetId, bundle, read.unreadable, read, embedding !== null, kept, "meaning");
};
