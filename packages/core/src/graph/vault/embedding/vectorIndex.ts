import type { CorpusEmbedding } from "../../adapters/ready/corpus";

import { EMBED_RECIPE, recipeId, sameRecipe, type EmbedRecipe } from "./recipe";

/**
 * The vector index (CONTEXT.md): one JSON file per recipe at `<vault>/.semantra/vectors-<id>.json` that
 * the Obsidian plugin and the CLI both read and write. An entry is a fact about a text, keyed by the
 * text's digest (`noteDigest`), so it never changes and two writers only ever add: a merge is a union
 * and nothing stored can be wrong. A note is fresh when its digest has an entry; only the texts with
 * none are embedded. Pure: the readers and writers with IO are the plugin's `vectorIndexFile.ts` and the
 * CLI's `indexFile.ts`, which both call these.
 */

/** The folder, at the vault root, that holds Semantra's derived state for the vault. */
export const INDEX_DIR = ".semantra";
/** Its `.gitignore`, one line, made on the first save and never on a read. */
export const INDEX_GITIGNORE = "*\n";
/** The layout this build reads and writes. A reader refuses a file whose `format` is above its own. */
export const VECTORS_FORMAT = 1;

export const vectorsFileName = (id: string = recipeId()): string => `vectors-${id}.json`;
export const markerFileName = (id: string = recipeId()): string => `indexing-${id}.json`;
/** Other recipes' files, which a writer clears once they are old. */
export const VECTORS_FILE_PATTERN = /^vectors-[0-9a-f]{8}\.json$/;
/** A recipe's marker, a file a writer set aside as corrupt, and the marker a takeover renamed aside: what a save's sweep may clear. */
export const MARKER_FILE_PATTERN = /^indexing-[0-9a-f]{8}\.json$/;
export const CORRUPT_FILE_PATTERN = /^vectors-[0-9a-f]{8}\.json\.corrupt$/;
export const STALE_MARKER_FILE_PATTERN = /^indexing-[0-9a-f]{8}\.json\.stale-.+$/;

const DAY_MS = 24 * 60 * 60 * 1000;
/** An entry a writer used is written again with `used` moved to now only when it is older than this. */
export const USED_TOUCH_AGE_MS = DAY_MS;
/** A save prunes the entries no writer used for this long, and clears the files of other recipes this old. */
export const ENTRY_MAX_AGE_MS = 30 * DAY_MS;
/** A pass saves this often, so a killed first index loses at most this much work. */
export const SAVE_EVERY_MS = 15_000;
/** The marker's beat, and when a beat is too old to count. */
export const MARKER_BEAT_MS = 5_000;
export const MARKER_STALE_MS = 60_000;

/** One text's vectors. Fields a writer does not know are kept as they are. */
export interface VectorEntry {
  [unknown: string]: unknown;
  /** Epoch ms, the last time a writer used it. */
  used: number;
  /** Base64 of `dims` int8 bytes: the mean of the passages' float vectors, normalised, then int8. */
  vector: string;
  /** One base64 int8 vector per passage, in `passagesOf` order. At least one. */
  passages: string[];
}

export interface VectorIndex {
  [unknown: string]: unknown;
  format: number;
  recipe: EmbedRecipe;
  /** Informational: who wrote the file last. */
  writer: string;
  /** By the digest of the embeddable text. */
  entries: Record<string, VectorEntry>;
}

export const emptyVectorIndex = (writer: string, recipe: Readonly<EmbedRecipe> = EMBED_RECIPE): VectorIndex => ({
  format: VECTORS_FORMAT,
  recipe: { ...recipe },
  writer,
  entries: {},
});

/** What reading a file's text gave. `torn` is a file that is not whole JSON yet (someone is writing it, or it is damaged). */
export type ParsedVectorIndex =
  | { kind: "ok"; index: VectorIndex }
  | { kind: "torn" }
  | { kind: "foreign"; why: "format" | "recipe" };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The base64 length of `dims` bytes. A vector of any other length is not this recipe's. */
const base64Length = (dims: number): number => Math.ceil(dims / 3) * 4;

/** An entry that holds this recipe's shape, or `null`: a damaged entry is dropped and its text embedded again. */
const entryOf = (value: unknown, dims: number): VectorEntry | null => {
  if (!isRecord(value)) return null;
  const { vector, passages, used } = value;
  const length = base64Length(dims);
  if (typeof vector !== "string" || vector.length !== length) return null;
  if (!Array.isArray(passages) || passages.length === 0) return null;
  if (!passages.every((passage) => typeof passage === "string" && passage.length === length)) return null;
  return { ...value, used: typeof used === "number" && Number.isFinite(used) ? used : 0, vector, passages: passages as string[] };
};

/**
 * Reads a file's text. A file that is not whole JSON, or whose shape is not an index, is `torn`, so the
 * caller retries it before calling it corrupt. A file of a `format` above this build's, or whose header
 * is another recipe's, is `foreign`: usable by nobody here, and never overwritten by a build that
 * cannot read it.
 */
export const parseVectorIndex = (text: string, recipe: Readonly<EmbedRecipe> = EMBED_RECIPE): ParsedVectorIndex => {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { kind: "torn" };
  }
  // The format comes first: a newer build may lay the file out another way, and this build must not take that for damage.
  if (isRecord(json) && typeof json.format === "number" && json.format > VECTORS_FORMAT) return { kind: "foreign", why: "format" };
  if (!isRecord(json) || typeof json.format !== "number" || !isRecord(json.recipe) || !isRecord(json.entries)) return { kind: "torn" };
  if (!sameRecipe(json.recipe, recipe)) return { kind: "foreign", why: "recipe" };
  const entries: Record<string, VectorEntry> = {};
  for (const [digest, value] of Object.entries(json.entries)) {
    const entry = entryOf(value, recipe.dims);
    if (entry) entries[digest] = entry;
  }
  return { kind: "ok", index: { ...json, format: json.format, recipe: json.recipe as unknown as EmbedRecipe, writer: typeof json.writer === "string" ? json.writer : "", entries } };
};

/** The file's text. Unknown fields the parse kept are written back as they were. */
export const serializeVectorIndex = (index: VectorIndex): string => JSON.stringify(index);

/**
 * `base` with this writer's entries added. An entry the file already holds keeps its bytes (equal
 * digests mean equal bytes), takes the larger `used`, and keeps any field this build does not know. The
 * base is not changed.
 */
export const mergeDelta = (base: VectorIndex, delta: Readonly<Record<string, VectorEntry>>, writer: string): VectorIndex => {
  const entries: Record<string, VectorEntry> = { ...base.entries };
  for (const [digest, entry] of Object.entries(delta)) {
    const had = entries[digest];
    entries[digest] = had ? { ...entry, ...had, used: Math.max(had.used, entry.used) } : entry;
  }
  return { ...base, writer, entries };
};

/** `index` without the entries no writer used since `now - maxAge`. Touch the notes still in the vault first. */
export const pruneVectorIndex = (index: VectorIndex, now: number, maxAge: number = ENTRY_MAX_AGE_MS): VectorIndex => {
  const entries: Record<string, VectorEntry> = {};
  for (const [digest, entry] of Object.entries(index.entries)) {
    if (now - entry.used <= maxAge) entries[digest] = entry;
  }
  return { ...index, entries };
};

/** What the index knows of the digests a vault holds. */
export interface Freshness {
  /** The digests with no entry, once each, in the order the vault lists them: the only texts to embed. */
  missing: string[];
  /** The digests with an entry whose `used` is older than a day: to write again with `used` moved to now. */
  touch: string[];
  /** How many of the distinct digests have an entry. */
  fresh: number;
}

/**
 * Whether each digest has an entry. There is nothing else to check, because the digest covers the whole
 * embedded text and the recipe covers everything else.
 */
export const checkFreshness = (index: Pick<VectorIndex, "entries">, digests: Iterable<string>, now: number): Freshness => {
  const seen = new Set<string>();
  const result: Freshness = { missing: [], touch: [], fresh: 0 };
  for (const digest of digests) {
    if (seen.has(digest)) continue;
    seen.add(digest);
    const entry = index.entries[digest];
    if (!entry) {
      result.missing.push(digest);
      continue;
    }
    result.fresh += 1;
    if (now - entry.used > USED_TOUCH_AGE_MS) result.touch.push(digest);
  }
  return result;
};

/** The entries as a writer's delta for the digests it touched: the entry with `used` moved to now. */
export const touchEntries = (index: Pick<VectorIndex, "entries">, digests: Iterable<string>, now: number): Record<string, VectorEntry> => {
  const touched: Record<string, VectorEntry> = {};
  for (const digest of digests) {
    const entry = index.entries[digest];
    if (entry) touched[digest] = { ...entry, used: now };
  }
  return touched;
};

/** The digests a save wrote that the read-back does not hold: a rename by another writer overwrote them. */
export const missingAfterSave = (written: Iterable<string>, readBack: VectorIndex): string[] => {
  const missing: string[] = [];
  for (const digest of written) if (!readBack.entries[digest]) missing.push(digest);
  return missing;
};

/**
 * What the Scene's embedding takes of an index: the entries' note vectors and the recipe's model, dtype and dims. A
 * whole {@link VectorIndex} is one. The app, which holds only the entries (not the file's header), hands in a smaller
 * object, so it never carries the recipe's `runtime` string (it names onnxruntime, which the app bundle must not).
 */
export interface EmbeddingSource {
  recipe: Pick<EmbedRecipe, "model" | "dtype" | "dims">;
  entries: Readonly<Record<string, Pick<VectorEntry, "vector">>>;
}

/**
 * The index as a Corpus embedding for the Scene: `vectors[path]` is the note vector of the entry its
 * current digest names, so an edited note picks up its new vector at once and an entry no note has is
 * never shown. `digests[path]` is that digest, for a reader that keeps the texts' term docs (ticket 054).
 * `null` when no note has an entry.
 */
export const toCorpusEmbedding = (index: EmbeddingSource, notes: readonly { path: string; digest: string }[]): CorpusEmbedding | null => {
  const vectors: Record<string, string> = {};
  const digests: Record<string, string> = {};
  for (const note of notes) {
    const entry = index.entries[note.digest];
    if (!entry) continue;
    vectors[note.path] = entry.vector;
    digests[note.path] = note.digest;
  }
  if (Object.keys(vectors).length === 0) return null;
  return { model: index.recipe.model, dtype: index.recipe.dtype, dims: index.recipe.dims, encoding: "int8-base64", vectors, digests };
};

/** The advisory marker a writer keeps while it embeds (`indexing-<id>.json`). Correctness never reads it. */
export interface IndexMarker {
  writer: string;
  pid: number;
  host: string;
  /** Epoch ms of the claim. */
  since: number;
  /** Epoch ms of the last beat. */
  beat: number;
  done: number;
  total: number;
}

export const parseMarker = (text: string): IndexMarker | null => {
  try {
    const json: unknown = JSON.parse(text);
    if (!isRecord(json)) return null;
    const { writer, pid, host, since, beat, done, total } = json;
    if (typeof writer !== "string" || typeof host !== "string") return null;
    if (typeof pid !== "number" || typeof since !== "number" || typeof beat !== "number") return null;
    return { writer, pid, host, since, beat, done: typeof done === "number" ? done : 0, total: typeof total === "number" ? total : 0 };
  } catch {
    return null;
  }
};

/** Whether the marker's beat is recent enough to mean someone is embedding right now. */
export const markerIsFresh = (marker: IndexMarker, now: number): boolean => now - marker.beat < MARKER_STALE_MS;
