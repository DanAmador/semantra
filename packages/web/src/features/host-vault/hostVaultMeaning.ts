import {
  checkFreshness,
  EMBED_MODEL,
  SAVE_EVERY_MS,
  toCorpusEmbedding,
  touchEntries,
  USED_TOUCH_AGE_MS,
  type CorpusEmbedding,
  type EmbeddingSource,
  type VaultBundle,
  type VaultFile,
  type VectorEntry,
} from "@semantra/core";

import { rememberTermDocs } from "@/entities/query/lib/importedConnector/termDocs";
import { pruneVectors, recallVectors, rememberVectors } from "@/features/obsidian-connector/vaultDirectory";
import {
  embeddableNotes,
  embedVault,
  loadVaultModel,
  vectorsByKey,
  type EmbeddableNote,
  type MadeVectors,
} from "@/features/obsidian-connector/vaultEmbedding";
import type { HostVectorIndex, HostVectorRead } from "@/shared/host/hostPort";

/**
 * What the host's vault means (ticket 022): the same embed pass and vector cache as the vault folder
 * Connector (`vaultSync.ts`), split in two so the vault never waits for the model. `recall` is quick
 * (a hash per note and one IndexedDB read, no model): a read shows what is already known at once.
 * `embedRest` embeds the notes the cache lacks (loading the model, downloading it the first time)
 * and remembers them, so the next read finds them.
 *
 * The cache is the app's IndexedDB, or, when the host keeps the shared vector index (`HostPort.vectorIndex`, ticket 031),
 * that file: `store` is passed to both and they read and write it instead, by the digest of each note's text, so a
 * note the CLI embedded is never embedded here and the reverse.
 */
export interface Recalled {
  notes: EmbeddableNote[];
  vectors: ReadonlyMap<string, string>;
  /** The keys of the notes with no vector yet. */
  missing: string[];
  /** The shared index's entries as read, by the digest of each text, when the host keeps one (`recall`'s `store`): what a pass adds to. */
  entries?: Readonly<Record<string, VectorEntry>>;
}

/**
 * What a pass did: whether the model loaded, the embedding it ends with, how many vectors are new to the
 * caller (made by the pass, or found in the shared index when the pass began, which the caller's read did not have),
 * and the keys still without one. With the model loaded, a key still without a vector is a note the
 * model chokes on.
 */
export interface Embedded {
  loaded: boolean;
  embedding: CorpusEmbedding | null;
  made: number;
  unembedded: string[];
  /** The embed Worker stopped part way: the notes after that point have no vector, and none is blamed. */
  stopped?: boolean;
}

/** The vectors as an embedding by note path, or null when no note has one. */
const embeddingOf = (notes: readonly EmbeddableNote[], vectors: ReadonlyMap<string, string>, model: { model: string; dtype: string }): CorpusEmbedding | null => {
  const byPath: Record<string, string> = {};
  const digests: Record<string, string> = {};
  for (const note of notes) {
    const vector = vectors.get(note.key);
    if (vector === undefined) continue;
    byPath[note.path] = vector;
    digests[note.path] = note.digest;
  }
  const first = Object.values(byPath)[0];
  if (first === undefined) return null;
  return { ...model, dims: atob(first).length, encoding: "int8-base64", vectors: byPath, digests };
};

/** The one model vault vectors are made with: read off a note's key (`model|dtype|hash`). */
const modelOf = (note: EmbeddableNote) => {
  const [model = "", dtype = ""] = note.key.split("|");
  return { model, dtype };
};

/**
 * The recipe's part the Scene's embedding names. The app never builds a whole index (the file's header, with the recipe's
 * `runtime`, is the host's to write), and reads `EMBED_MODEL`, never `EMBED_RECIPE`: the app bundle must not carry onnxruntime's name.
 */
const SCENE_RECIPE = { model: EMBED_MODEL.model, dtype: EMBED_MODEL.dtype, dims: EMBED_MODEL.dims } as const;
const sceneOf = (entries: Readonly<Record<string, VectorEntry>>): EmbeddingSource => ({ recipe: SCENE_RECIPE, entries });

/** The last entries a store gave whole, for a read that finds the file busy or of a newer build: what is shown stays. */
const lastGood = new WeakMap<HostVectorIndex, Readonly<Record<string, VectorEntry>>>();
/**
 * The digests this session wrote a newer `used` for, and when. A vault read again before that save landed does not rewrite the
 * file for them; once the touch is a day old (`USED_TOUCH_AGE_MS`) they are touched again, so a session that stays open for
 * weeks keeps the notes still in the vault out of the 30 day prune.
 */
const touchedAt = new WeakMap<HostVectorIndex, Map<string, number>>();

/**
 * `recall` over the shared index file: no model, a stat and (when the file moved) one parse. A file that is busy or of
 * a newer build (`unavailable`) embeds nothing and keeps the last good index on show. Entries a day old are written
 * again with `used` moved to now, as the CLI does, so the 30 day prune spares the notes still in the vault.
 */
const recallFromStore = async (store: HostVectorIndex, notes: EmbeddableNote[]): Promise<Recalled & { embedding: CorpusEmbedding | null }> => {
  let read: HostVectorRead;
  try {
    read = await store.read();
  } catch (error) {
    console.warn("Semantra: the vector index could not be read.", error);
    read = { kind: "unavailable", why: "busy" };
  }
  const unavailable = read.kind === "unavailable";
  if (read.kind === "unavailable" && read.why === "foreign") {
    console.warn("Semantra: the vector index in .semantra/ was written by a newer Semantra, or for another model. Similar leaves it as it is.");
  }
  const entries: Readonly<Record<string, VectorEntry>> = read.kind === "ok" ? read.index.entries : unavailable ? (lastGood.get(store) ?? {}) : {};
  if (read.kind === "ok") lastGood.set(store, read.index.entries);
  const vectors = new Map<string, string>();
  for (const note of notes) {
    const entry = entries[note.digest];
    if (entry) vectors.set(note.key, entry.vector);
  }
  // A file that cannot be read now has no notes "missing": nothing is embedded into a place that cannot be saved.
  const missing = unavailable ? [] : notes.filter((note) => !vectors.has(note.key)).map((note) => note.key);
  if (read.kind === "ok") {
    const now = Date.now();
    const seen = touchedAt.get(store) ?? new Map<string, number>();
    touchedAt.set(store, seen);
    const due = checkFreshness({ entries }, notes.map((note) => note.digest), now).touch.filter((digest) => {
      const at = seen.get(digest);
      return at === undefined || now - at >= USED_TOUCH_AGE_MS;
    });
    if (due.length > 0) {
      due.forEach((digest) => seen.set(digest, now));
      store.save(touchEntries({ entries }, due, now)).catch((error) => console.warn("Semantra: the vector index could not be touched.", error));
    }
  }
  return { notes, vectors, missing, entries, embedding: toCorpusEmbedding(sceneOf(entries), notes) };
};

export const recall = async (
  bundle: VaultBundle,
  files: readonly VaultFile[],
  store?: HostVectorIndex,
): Promise<Recalled & { embedding: CorpusEmbedding | null }> => {
  const notes = embeddableNotes(bundle, files);
  // Before either branch returns: the Scene finds these words by digest (059).
  rememberTermDocs(notes);
  if (store) return recallFromStore(store, notes);
  let vectors: ReadonlyMap<string, string> = new Map();
  try {
    vectors = (await recallVectors(notes.map((note) => note.key))).vectors;
  } catch (error) {
    console.warn("Semantra: the vector cache could not be read; the vault's meaning is worked out again.", error);
  }
  const missing = notes.filter((note) => !vectors.has(note.key)).map((note) => note.key);
  return { notes, vectors, missing, embedding: notes[0] ? embeddingOf(notes, vectors, modelOf(notes[0])) : null };
};

/**
 * `known` as the file holds it NOW. A pass is queued with what the read found, and by the time it runs the file has moved:
 * the pass before it saved a checkpoint, the CLI embedded some of the notes, or a poll of our own checkpoint queued this one
 * mid-pass. Embedding from the old picture would make those vectors again. A file that cannot be read now keeps the picture the
 * read had, and so does one that is gone (nobody deletes it, so that is a first run, and then nothing was found before either).
 */
const refreshKnown = async (store: HostVectorIndex, known: Recalled): Promise<Recalled> => {
  let read: HostVectorRead;
  try {
    read = await store.read();
  } catch {
    return known;
  }
  if (read.kind !== "ok") return known;
  lastGood.set(store, read.index.entries);
  const vectors = new Map<string, string>();
  for (const note of known.notes) {
    const entry = read.index.entries[note.digest];
    if (entry) vectors.set(note.key, entry.vector);
  }
  return { ...known, vectors, missing: known.missing.filter((key) => !vectors.has(key)), entries: read.index.entries };
};

/** Where an index pass keeps what it makes: in memory for the Scene, and in the file every 15 seconds, on a stop and at the end. */
const startIndexPass = (store: HostVectorIndex, known: Recalled) => {
  // The file's entries the Scene's embedding is built over; a pass reads them again just before it embeds.
  let base: Readonly<Record<string, VectorEntry>> = known.entries ?? {};
  // Everything this pass made, for the Scene; and the part of it the file does not hold yet.
  const made: Record<string, VectorEntry> = {};
  const unsaved: Record<string, VectorEntry> = {};
  let lastSave = Date.now();
  let saving: Promise<void> = Promise.resolve();
  let warned = false;
  const warnOnce = (why: string) => {
    if (warned) return;
    warned = true;
    console.warn(`Semantra: the vault's vectors could not be saved to .semantra/ (${why}); they are kept and tried again.`);
  };
  const flush = (): Promise<void> => {
    saving = saving.then(async () => {
      const batch = { ...unsaved };
      if (Object.keys(batch).length === 0) return;
      try {
        const saved = await store.save(batch);
        if (saved.status === "saved") {
          for (const digest of Object.keys(batch)) if (!saved.lost.includes(digest)) delete unsaved[digest];
        } else {
          warnOnce(saved.why);
        }
      } catch (error) {
        warnOnce(error instanceof Error ? error.message : String(error));
      }
    });
    return saving;
  };
  return {
    rebase: (entries: Readonly<Record<string, VectorEntry>> | undefined) => {
      base = entries ?? base;
    },
    onVectors: (batch: MadeVectors[]) => {
      const at = Date.now();
      for (const item of batch) {
        const entry: VectorEntry = { used: at, vector: item.vector, passages: item.passages };
        made[item.digest] = entry;
        unsaved[item.digest] = entry;
      }
      if (at - lastSave >= SAVE_EVERY_MS) {
        lastSave = at;
        void flush();
      }
    },
    /** The last save, and again for an entry a rival's rename took. Also when the pass stopped: what it made is a fact worth keeping. */
    finish: async () => {
      for (let attempt = 0; attempt < 3 && Object.keys(unsaved).length > 0; attempt += 1) await flush();
      if (Object.keys(unsaved).length > 0) console.warn(`Semantra: ${Object.keys(unsaved).length} vectors could not be saved to .semantra/; they are made again next time.`);
    },
    /** The embedding the Scene shows: the file's entries and this pass's, by each note's current digest. */
    embedding: (notes: readonly EmbeddableNote[]) => toCorpusEmbedding(sceneOf({ ...base, ...made }), notes),
  };
};

export interface EmbedRestOptions {
  /** The host's shared vector index: made vectors go to it, in place of the IndexedDB cache. */
  store?: HostVectorIndex;
  /** A passage was embedded: a host beats its marker from this. */
  onActivity?: () => void;
}

/**
 * Embeds the notes `recall` found no vector for and remembers them. The model is loaded first, so a
 * model that will not load (`loaded: false`, nothing embedded) is told apart from notes the model
 * chokes on (`loaded: true`, their keys in `unembedded`). A pass that ends with no vector at all, or
 * whose Worker stopped before it made one, is a load failure too. `made` counts the vectors this pass made,
 * apart from the cached ones `embedVault` hands back. `signal` stops it between notes (it then
 * rejects, and remembers nothing in the IndexedDB cache; with `store`, what it made so far is saved first).
 * `onProgress` hears how many of the notes are done (cached ones count).
 */
export const embedRest = async (
  known: Recalled,
  signal?: AbortSignal,
  onProgress?: (done: number, total: number) => void,
  options: EmbedRestOptions = {},
): Promise<Embedded> => {
  const pass = options.store ? startIndexPass(options.store, known) : null;
  try {
    return await embedAll(known, signal, onProgress, options, pass);
  } finally {
    await pass?.finish();
  }
};

const embedAll = async (
  known: Recalled,
  signal: AbortSignal | undefined,
  onProgress: ((done: number, total: number) => void) | undefined,
  options: EmbedRestOptions,
  pass: ReturnType<typeof startIndexPass> | null,
): Promise<Embedded> => {
  try {
    await loadVaultModel();
  } catch (error) {
    if (signal?.aborted) throw error;
    console.warn("Semantra: the embedding model would not load.", error);
    return { loaded: false, embedding: null, made: 0, unembedded: known.missing };
  }
  signal?.throwIfAborted();
  // With the shared index, from the file as it is now (see `refreshKnown`); `known` stays what the caller saw, so what the
  // refresh brought in counts as new to the caller below, and the Scene is shown it.
  const current = options.store ? await refreshKnown(options.store, known) : known;
  pass?.rebase(current.entries);
  signal?.throwIfAborted();
  let workerStopped = false;
  const embedding = await embedVault(known.notes, {
    cached: current.vectors,
    ...(signal ? { signal } : {}),
    ...(onProgress ? { onProgress } : {}),
    ...(pass ? { onVectors: pass.onVectors } : {}),
    ...(options.onActivity ? { onPassage: options.onActivity } : {}),
    onWorkerStopped: () => {
      workerStopped = true;
    },
  });
  // No vector at all once the model loaded is the model failing, not every note choking (F11).
  if (!embedding) return { loaded: false, embedding: null, made: 0, unembedded: known.missing };
  const used = vectorsByKey(embedding, known.notes);
  const fresh = Object.fromEntries(Object.entries(used).filter(([key]) => !known.vectors.has(key)));
  // A Worker that stopped is no note's fault: none is blamed, and the next pass tries them again.
  // Stopped before it made anything, it is a load failure too (F11).
  const unembedded = workerStopped ? [] : known.missing.filter((key) => used[key] === undefined);
  if (workerStopped && Object.keys(fresh).length === 0) return { loaded: false, embedding, made: 0, unembedded: known.missing };
  if (Object.keys(fresh).length > 0 && !pass) {
    try {
      await rememberVectors(fresh);
      await pruneVectors().catch(() => undefined);
    } catch (error) {
      console.warn("Semantra: the vault's vectors could not be kept; they are worked out again next time.", error);
    }
  }
  // With the shared index, the Scene is fed by core's `toCorpusEmbedding` over the file's entries and this pass's.
  const shown = pass?.embedding(known.notes) ?? embedding;
  return { loaded: true, embedding: shown, made: Object.keys(fresh).length, unembedded, stopped: workerStopped };
};
