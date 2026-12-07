import {
  EMBED_MODEL,
  embeddableNotes as embeddableNotesOf,
  encodeInt8,
  meanNormalised,
  passagesOf,
  type CorpusEmbedding,
  type VaultBundle,
  type VaultFile,
} from "@semantra/core";

import { loadEmbedRunner } from "@/entities/query/lib/importedConnector/loadEmbedRunner";
import { isWorkerStopped } from "@/shared/lib/offThread";

/**
 * What a vault's notes are about, worked out in the browser (the spec's §5). Each note is split
 * into passages, each passage embedded on the embed Worker, then mean-pooled and normalised: the
 * same construction `embed_corpus.py` makes per node (`clamp(round(v * 127), -127, 127)` as int8,
 * base64), so the Dataset scores the way a Corpus's does and `scoreByMeaning` needs no change.
 *
 * A model that will not load gives `null` only when no note already has a vector: the Dataset then
 * imports with its structure and without meaning. Losing Similar is survivable; losing the graph
 * is not. The model loads lazily, before the first note that needs embedding, so a vault whose
 * every note is cached never loads it, and one that cannot load it keeps what it had cached.
 */

/**
 * The one model `meaning.ts` allows; `q8` is the file the Corpus pipeline embeds with. It is the recipe's
 * (core `EMBED_MODEL`, the recipe's model without its runtime), read at the recipe's pinned commit, which the vault's search is embedded at too
 * (`meaning.ts`) so the Worker loads one pipeline, not two.
 */
const MODEL = { model: EMBED_MODEL.model, dtype: EMBED_MODEL.dtype, revision: EMBED_MODEL.revision } as const;

/**
 * The embed Worker's runner, loaded the first time a note needs embedding, as `meaning.ts` does.
 * `loadEmbedRunner` imports the tab's `embedRunner` only then: a static import would pull it and the
 * inline Worker that carries the model's library into the Scene's boot path, since the Scene's boot
 * registers this Connector's pane (`sceneBoot -> registerObsidianConnector -> ObsidianConnectPane ->
 * vaultSync -> here`). Inside Obsidian it reads the Worker from the plugin folder (ticket 022). A
 * build without Similar (the public edition) never loads one; the vault imports without meaning.
 */
const runner = loadEmbedRunner;

/**
 * Loads the model vault vectors are made with, or rejects when it will not load (offline, a missing
 * Worker file). The host vault asks this first, to tell a model that will not load apart from a note
 * the model chokes on, which `embedVault` reports the same way (ticket 022).
 */
export const loadVaultModel = async (): Promise<void> => {
  await (await runner()).run("load", MODEL);
};

export interface EmbedVaultOptions {
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  /** Vectors already known, by each note's `key` (`EmbeddableNote`). What the vector cache recalled. */
  cached?: ReadonlyMap<string, string>;
  /** The embedding Worker stopped mid-pass: no later note is tried, and none is the model's fault (F11). */
  onWorkerStopped?: () => void;
  /**
   * A note was embedded: its vectors, as the shared vector index keeps them (ticket 031), so a host saves as the
   * pass goes instead of when it ends. One call per text made, never for a cached note. The passage vectors reach
   * the index only through here: the returned embedding is the Dataset's, which a Save may upload, and carries
   * the note vectors alone.
   */
  onVectors?: (batch: MadeVectors[]) => void;
  /** One passage was embedded: the work a host beats its marker from (not a timer, which a hidden window throttles). */
  onPassage?: () => void;
}

/** One text's vectors as an embed pass made them: the digest of the text, its note vector, and one vector per passage (base64 int8). */
export interface MadeVectors {
  digest: string;
  vector: string;
  passages: string[];
}

/** One note as the embed pass takes it: its node id, the exact text embedded, its digest, and its vector's cache key. */
export interface EmbeddableNote {
  path: string;
  text: string;
  /** The FNV-1a 64 of `text`: what the shared vector index (`.semantra/`) keys a note's vectors by. */
  digest: string;
  /**
   * `model|dtype|<digest>`: content-addressed, so a vector outlives the Dataset it was
   * made for, a rename, and a touched modified time, and is found again by any vault holding the
   * same text. The model and dtype are in the key, so a vector made by another model can never be
   * hit, whatever its dimensions.
   */
  key: string;
}

/**
 * The notes of a bundle that the embed pass works on, parsed once (core's `embeddableNotes`, which the
 * CLI uses too), each with the key the browser's vector cache keeps it under.
 */
export const embeddableNotes = (bundle: VaultBundle, files: readonly VaultFile[]): EmbeddableNote[] =>
  embeddableNotesOf(bundle, files).map((note) => ({ ...note, key: `${MODEL.model}|${MODEL.dtype}|${note.digest}` }));

/**
 * An embedding's vectors re-keyed from each note's path to its cache key, which is what the vector
 * cache keeps. A note with no vector is absent: it is tried again next time.
 */
export const vectorsByKey = (embedding: CorpusEmbedding, notes: readonly EmbeddableNote[]): Record<string, string> => {
  const kept: Record<string, string> = {};
  for (const note of notes) {
    const vector = embedding.vectors[note.path];
    if (vector !== undefined) kept[note.key] = vector;
  }
  return kept;
};

/**
 * The notes as a `CorpusEmbedding`. Cached notes take their vector from `options.cached`; the rest
 * are embedded, the model loading just before the first of them. If it will not load, those notes
 * go without a vector and the cached ones are kept; `null` comes back only when no note has a
 * vector at all. An abort always rethrows.
 */
export const embedVault = async (
  todo: readonly EmbeddableNote[],
  options: EmbedVaultOptions = {},
): Promise<CorpusEmbedding | null> => {
  if (todo.length === 0) return null;
  const vectors: Record<string, string> = {};
  let dims = 0;
  let done = 0;
  // The model loads just before the first note that has no cached vector, so a Refresh of an
  // unchanged vault never fetches it. Once a load has failed, no later note is embedded.
  let loaded = false;
  let modelMissing = false;
  const modelReady = async (): Promise<boolean> => {
    if (loaded) return true;
    if (modelMissing) return false;
    try {
      await (await runner()).run("load", MODEL);
      loaded = true;
    } catch (error) {
      if (options.signal?.aborted) throw error;
      // The model would not load: the notes already cached keep their meaning, the rest go without.
      // The person is told by the Similar notice the runner keeps (`embedNotice.ts`), once per start.
      modelMissing = true;
    }
    return loaded;
  };
  // A text shared by several notes is embedded once in a pass.
  const madeHere = new Map<string, string>();
  for (const note of todo) {
    options.signal?.throwIfAborted();
    const known = options.cached?.get(note.key) ?? madeHere.get(note.key);
    if (known) {
      vectors[note.path] = known;
    } else {
      const passages = passagesOf(note.text);
      if (passages.length > 0 && (await modelReady())) {
        try {
          const embed = await runner();
          const embedded: Float32Array[] = [];
          for (const passage of passages) {
            options.signal?.throwIfAborted();
            embedded.push(await embed.run("embed", { ...MODEL, text: passage }));
            options.onPassage?.();
          }
          const vector = meanNormalised(embedded);
          dims = vector.length;
          vectors[note.path] = encodeInt8(vector);
          madeHere.set(note.key, vectors[note.path]!);
          options.onVectors?.([{ digest: note.digest, vector: vectors[note.path]!, passages: embedded.map(encodeInt8) }]);
        } catch (error) {
          if (options.signal?.aborted) throw error;
          if (isWorkerStopped(error)) {
            // The Worker went, not this note: stop here, and say so (F11).
            modelMissing = true;
            loaded = false;
            options.onWorkerStopped?.();
          }
          // Otherwise the model loaded, so this note is what it choked on: it goes without a vector
          // (Similar skips it, and the next Refresh tries it again) and the rest keeps its meaning.
        }
      }
    }
    done += 1;
    options.onProgress?.(done, todo.length);
  }
  if (Object.keys(vectors).length === 0) return null;
  // Every vector is this model's: the key names the model and dtype, so a cached vector of another
  // model is never hit. With nothing embedded this run, the dimensions are read off a cached one.
  if (dims === 0) dims = atob(Object.values(vectors)[0]!).length;
  // Each note's text digest, so the Scene finds the words it remembered for it (`termDocs.ts`): hashes, never prose.
  const digests = Object.fromEntries(todo.filter((note) => vectors[note.path] !== undefined).map((note) => [note.path, note.digest]));
  return { model: MODEL.model, dtype: MODEL.dtype, dims, encoding: "int8-base64", vectors, digests };
};
