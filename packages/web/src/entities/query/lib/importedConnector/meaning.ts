import { cosine, decodeInt8, EMBED_MODEL, scoreSearch, scoreVectors, type CorpusEmbedding, type TermIndex, termIndex } from "@semantra/core";

import type { ImportedDataset } from "./datasetGraph";
import { importedSceneId } from "./identity";
import { loadEmbedRunner } from "./loadEmbedRunner";
import { termDocOf } from "./termDocs";

import type { NoteGroup } from "@/entities/query/model/namedQuery";
import { similarMode } from "@/shared/host/similarAccess";

/**
 * What an imported Dataset knows of meaning (CONTEXT.md: a Dataset that stores meaning offers
 * Similar). A Corpus file keeps its vectors under `corpus.embedding` (`embed_corpus.py`, web
 * `scripts/corpus/`, writes one per node); an Obsidian vault keeps them at the bundle's top
 * level. Both are read here. A search is embedded in the browser, on the embed
 * Worker (`embedTasks.ts`), with the same model (the same quantized ONNX file and tokenizer,
 * mean-pooled and normalised; the script pins the onnxruntime version transformers.js runs), so
 * the two vectors compare.
 *
 * Only the models listed here are loaded: a file names its model, and a file is not trusted to
 * name what the browser downloads.
 */

/** The models a file's vectors may come from, by the name the file gives. */
const MODELS: ReadonlySet<string> = new Set([EMBED_MODEL.model]);

/**
 * What the embed Worker is asked to load. The vault's model is read at the commit the vector index's
 * recipe pins, the same one the vault pass embeds with (`vaultEmbedding.ts`), so a search and the
 * notes share one pipeline in the Worker. A Corpus file's vectors name no commit, so its search reads `main`.
 */
const requestFor = (model: string, dtype: string): { model: string; dtype: string; revision?: string } =>
  model === EMBED_MODEL.model && dtype === EMBED_MODEL.dtype ? { model, dtype, revision: EMBED_MODEL.revision } : { model, dtype };

export interface DatasetMeaning {
  model: string;
  dtype: string;
  /** Normalised vectors by scene node id. */
  vectors: ReadonlyMap<string, Float32Array>;
  /**
   * The words of the notes that have a vector, by the same ids, for a typed search to fuse with the cosine (core's
   * `scoreSearch`). Null when the embedding has no digests or any of them has no remembered doc (`termDocs.ts`): a
   * Corpus file, or a saved or shared Scene opened where its vault was never read. Those rank by cosine alone.
   */
  terms: TermIndex | null;
}

const isEmbedding = (value: unknown): value is CorpusEmbedding => {
  if (typeof value !== "object" || value === null) return false;
  const embedding = value as Partial<CorpusEmbedding>;
  return (
    typeof embedding.model === "string" &&
    typeof embedding.dims === "number" &&
    embedding.encoding === "int8-base64" &&
    typeof embedding.vectors === "object" &&
    embedding.vectors !== null
  );
};

/**
 * The file's embedding, when one of its files carries one of a model this build loads. A Corpus
 * file keeps it under `corpus`; every later Connector that stores meaning keeps it at the top
 * level, which is where a vault bundle's is.
 */
const embeddingOf = (dataset: ImportedDataset): CorpusEmbedding | null => {
  for (const file of dataset.files) {
    const json = file.json as { embedding?: unknown; corpus?: { embedding?: unknown } } | null;
    for (const candidate of [json?.embedding, json?.corpus?.embedding]) {
      if (isEmbedding(candidate) && MODELS.has(candidate.model)) return candidate;
    }
  }
  return null;
};

/** FNV-1a over a string, folded into a running 32-bit hash. */
const fold = (hash: number, text: string): number => {
  let next = hash;
  for (let index = 0; index < text.length; index += 1) {
    next ^= text.charCodeAt(index);
    next = Math.imul(next, 16777619);
  }
  // A separator, so ["ab", "c"] and ["a", "bc"] differ.
  return Math.imul(next ^ 0xff, 16777619);
};

const digests = new WeakMap<object, number>();

/**
 * Changes whenever the Dataset's vectors do, and only then: 0 for a Dataset with none, otherwise a
 * digest of the embedding's CONTENT (model, dtype, dims, and each note's key, vector and text digest). The vault is
 * read again on every edit and its embedding is rebuilt each time as a new object, so identity is no
 * signal: the same vectors give the same number, and a sink keeps its scores (and the Scene's physics
 * stay put) until a vector truly changes. A sink's scores are kept under it
 * (`ConnectorMeaningWatch.revision`). Worked out once per embedding object.
 */
export const meaningRevision = (dataset: ImportedDataset): number => {
  const embedding = embeddingOf(dataset);
  if (!embedding) return 0;
  const known = digests.get(embedding);
  if (known !== undefined) return known;
  let hash = 2166136261;
  hash = fold(hash, `${embedding.model}|${embedding.dtype}|${embedding.dims}|${Object.keys(embedding.vectors).length}`);
  // Keys in order of their names, so the order a read lists the notes in does not count.
  for (const key of Object.keys(embedding.vectors).sort()) {
    hash = fold(hash, key);
    // A malformed file may hold anything here, and this runs inside a store snapshot: a value that is
    // not a string is its own marker, never read as text.
    const vector: unknown = embedding.vectors[key];
    hash = fold(hash, typeof vector === "string" ? vector : "\u0000not-a-vector");
    // A text that changed is a note to score again, though its vector may not have moved.
    const digest: unknown = embedding.digests?.[key];
    hash = fold(hash, typeof digest === "string" ? digest : "");
  }
  // 0 is "no vectors": never a digest.
  const digest = (hash >>> 0) || 1;
  digests.set(embedding, digest);
  return digest;
};

/** All or nothing: a term index over the notes that have a vector, or null, so the Scene never ranks on half of one. */
const termsOf = (dataset: ImportedDataset, embedding: CorpusEmbedding, vectors: ReadonlyMap<string, Float32Array>): TermIndex | null => {
  const noteDigests = embedding.digests;
  if (!noteDigests) return null;
  const docs = [];
  for (const [rawId] of Object.entries(embedding.vectors)) {
    const id = importedSceneId(dataset.id, rawId);
    if (!vectors.has(id)) continue;
    const digest = noteDigests[rawId];
    const doc = typeof digest === "string" ? termDocOf(digest) : undefined;
    if (!doc) return null;
    docs.push([id, doc] as const);
  }
  return termIndex(docs);
};

const decoded = new WeakMap<ImportedDataset, DatasetMeaning | null>();

/** Whether the Dataset stores meaning: its file carries vectors of a model this build loads. Cheap. */
export const storesMeaning = (dataset: ImportedDataset): boolean => embeddingOf(dataset) !== null;

/** The Dataset's vectors by scene node id, decoded once per Dataset; `null` when it stores none. */
export const datasetMeaning = (dataset: ImportedDataset): DatasetMeaning | null => {
  if (decoded.has(dataset)) return decoded.get(dataset)!;
  const embedding = embeddingOf(dataset);
  let meaning: DatasetMeaning | null = null;
  if (embedding) {
    const vectors = new Map<string, Float32Array>();
    for (const [rawId, base64] of Object.entries(embedding.vectors)) {
      const vector = decodeInt8(base64, embedding.dims);
      if (vector) vectors.set(importedSceneId(dataset.id, rawId), vector);
    }
    meaning = { model: embedding.model, dtype: embedding.dtype, vectors, terms: termsOf(dataset, embedding, vectors) };
  }
  decoded.set(dataset, meaning);
  return meaning;
};

/**
 * The embed Worker's runner, loaded the first time anything embeds (`loadEmbedRunner.ts` says from
 * where). A build without Similar (plugin spec R8, the public edition) never loads one; a search then
 * fails as a model that cannot load does.
 */
const runner = loadEmbedRunner;

/**
 * Scores the candidates against a stored note's vector with core's `scoreVectors`: deviations above
 * the Dataset's mean cosine, the scale a typed sink on the same vault uses (`scoreByMeaning`), so the
 * sinks' one threshold means the same for both. No embedding: the anchor's vector is already stored.
 * An anchor with no vector scores nothing.
 */
export const scoreByStoredAnchor = (
  dataset: ImportedDataset,
  anchorNodeId: string,
  candidateNodeIds: readonly string[],
  limit: number,
): { nodeId: string; score: number }[] => {
  const meaning = datasetMeaning(dataset);
  const anchor = meaning?.vectors.get(anchorNodeId);
  if (!meaning || !anchor) return [];
  return scoreVectors(anchor, meaning.vectors, { ids: candidateNodeIds, limit }).map(({ id, score }) => ({
    nodeId: id,
    score,
  }));
};

const memberships = new WeakMap<DatasetMeaning, { key: string; members: ReadonlyMap<string, string[]> }>();

/**
 * Every note of the Dataset under its nearest group's central note, so no note is in two groups. A
 * central note is always in its own group. The last grouping asked is kept per Dataset, as every sink
 * of it asks.
 */
export const noteGroupMembers = (
  meaning: DatasetMeaning,
  groups: readonly NoteGroup[],
): ReadonlyMap<string, string[]> => {
  const key = JSON.stringify(groups);
  const known = memberships.get(meaning);
  if (known?.key === key) return known.members;
  const dims = meaning.vectors.values().next().value?.length ?? 0;
  const centers = groups.flatMap(({ noteId, center }) => {
    const vector = decodeInt8(center, dims);
    return vector ? [{ noteId, vector }] : [];
  });
  const members = new Map(centers.map(({ noteId }): [string, string[]] => [noteId, []]));
  for (const [id, vector] of meaning.vectors) {
    let nearest = members.has(id) ? id : undefined;
    let bestFit = -Infinity;
    if (nearest === undefined) {
      for (const center of centers) {
        const fit = cosine(vector, center.vector);
        if (fit <= bestFit) continue;
        bestFit = fit;
        nearest = center.noteId;
      }
    }
    if (nearest !== undefined) members.get(nearest)!.push(id);
  }
  memberships.set(meaning, { key, members });
  return members;
};

/** What the least alike note of a group scores. Above 0, so the group's sink still pulls it. */
const MIN_MEMBER_SCORE = 0.05;

/**
 * Scores the candidates that are in one group, and no others: how alike each is to the group's central
 * note (to the group's center once that note is gone from the vault). Being in the group is what makes
 * a note the sink's, so every member scores above 0 however far it is from the central note.
 */
export const scoreByNoteGroup = (
  dataset: ImportedDataset,
  anchorNodeId: string,
  groups: readonly NoteGroup[],
  candidateNodeIds: readonly string[],
): { nodeId: string; score: number }[] => {
  const meaning = datasetMeaning(dataset);
  const group = groups.find(({ noteId }) => noteId === anchorNodeId);
  if (!meaning || !group) return [];
  const members = new Set(noteGroupMembers(meaning, groups).get(anchorNodeId));
  const ids = candidateNodeIds.filter((id) => members.has(id));
  const anchor = meaning.vectors.get(anchorNodeId) ?? decodeInt8(group.center, meaning.vectors.values().next().value?.length ?? 0);
  if (!anchor || ids.length === 0) return [];
  return scoreVectors(anchor, meaning.vectors, { ids, limit: ids.length }).map(({ id, score }) => ({
    nodeId: id,
    score: Math.max(MIN_MEMBER_SCORE, score),
  }));
};

/**
 * Searches already embedded, by model and text, latest last. A Scene that fills or empties runs
 * its searches again (`useSemanticQueryRuntime`), with the same text: they score again, but are
 * not embedded again.
 */
const embedded = new Map<string, Promise<Float32Array>>();
const EMBEDDED_KEPT = 64;

const embedSearch = (meaning: DatasetMeaning, text: string): Promise<Float32Array> => {
  const key = `${meaning.model}|${meaning.dtype}|${text}`;
  let vector = embedded.get(key);
  if (vector) {
    embedded.delete(key);
  } else {
    vector = runner().then((embed) => embed.run("embed", { ...requestFor(meaning.model, meaning.dtype), text }));
    // A failed embedding is tried again on the next search, not remembered.
    vector.catch(() => {
      if (embedded.get(key) === vector) embedded.delete(key);
    });
    if (embedded.size >= EMBEDDED_KEPT) embedded.delete(embedded.keys().next().value!);
  }
  embedded.set(key, vector);
  return vector;
};

/**
 * Start loading the model a Dataset's vectors come from, on the embed Worker, so its first search
 * does not wait for it. Called when a Dataset that stores meaning is imported; does nothing for
 * one that stores none. A load that fails is tried again by the first search, and is said on the
 * Similar notice (`embedNotice.ts`, through the runner), not swallowed.
 */
export const prewarmMeaning = (dataset: ImportedDataset): void => {
  const embedding = embeddingOf(dataset);
  // Loading a model ahead of time is no reason to ask the person for it.
  if (!embedding || similarMode() !== "on") return;
  void runner()
    .then((embed) => embed.run("load", requestFor(embedding.model, embedding.dtype)))
    // Said already, once per start, by the notice the runner keeps; nothing more to do here.
    .catch(() => undefined);
};

/**
 * Score nodes of the Dataset against text, 0 to 1: the cosine of the text's vector and each
 * node's, fused with BM25 over the notes' text when the Dataset has it (`terms`), as deviations above the mean
 * over every node of the Dataset (core's `scoreSearch`, which `semantra search` uses too). `nodeIds` limits what is returned to those nodes (the ones in the
 * Scene); nodes without a vector get no score.
 */
export const scoreByMeaning = async (
  meaning: DatasetMeaning,
  text: string,
  options: { nodeIds?: readonly string[]; limit: number; signal?: AbortSignal },
): Promise<{ nodeId: string; score: number }[]> => {
  options.signal?.throwIfAborted();
  const query = await embedSearch(meaning, text.trim());
  options.signal?.throwIfAborted();
  return scoreSearch(query, text.trim(), meaning.vectors, meaning.terms, {
    ...(options.nodeIds ? { ids: options.nodeIds } : {}),
    limit: options.limit,
  }).map(
    ({ id, score }) => ({ nodeId: id, score }),
  );
};
