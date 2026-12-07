import { basename } from "node:path";

import { bestPassage, decodeInt8, EMBED_RECIPE, passagesOf, scoreSearch, termDoc, termIndex } from "@semantra/core";

import { closeOnAbort, type Embedder } from "./embedPool";
import { refreshIndex, stoppedLine, type RefreshOptions, type RefreshResult } from "./refresh";

/**
 * `semantra search`: bring the index up to date (`refresh.ts`), embed the query, and rank the vault's
 * notes with core's `scoreSearch`, the scoring the Scene's Similar uses, so the two agree up to the notes
 * each side holds: the note's cosine to the query fused with BM25 over the note's text. A hit is a note
 * with the passage of it that matched.
 */

export interface Hit {
  /** The note, relative to the vault, with forward slashes: the path the walk found. */
  path: string;
  /** 0 to 1: the fused rank (cosine and BM25) as deviations above its mean over the vault's notes. Clamps, so several can tie at 1. Hits are sorted by it. */
  score: number;
  /** The note's cosine to the query. Not the sort key: a later hit can have a higher one. */
  cosine: number;
  passage: { index: number; cosine: number; text: string };
}

export interface SearchOutput {
  query: string;
  vault: string;
  hits: Hit[];
  /** Notes with no vector yet: above 0 only while another writer embeds, or after a stop. */
  pending: number;
  /** Notes in the vault that can be embedded. */
  notes: number;
  /** Notes this run embedded. */
  embedded: number;
  /** Notes the model could not embed. */
  failed: number;
}

export interface SearchOptions extends Omit<RefreshOptions, "name"> {
  query: string;
  limit: number;
}

/** Four decimals: a score is not worth more, and the answer stays short. */
export const round = (value: number): number => Math.round(value * 1e4) / 1e4;

/** The vector of each note that has one in the index, by the note's path. A note whose entry is missing or unreadable is left out. */
export const noteVectors = (refreshed: Pick<RefreshResult, "notes" | "index">): Map<string, Float32Array> => {
  const vectors = new Map<string, Float32Array>();
  for (const note of refreshed.notes) {
    const entry = refreshed.index.entries[note.digest];
    const vector = entry && decodeInt8(entry.vector, EMBED_RECIPE.dims);
    if (vector) vectors.set(note.path, vector);
  }
  return vectors;
};

const rank = (
  query: Float32Array,
  text: string,
  refreshed: Pick<RefreshResult, "notes" | "index">,
  limit: number,
): Hit[] => {
  const { notes, index } = refreshed;
  const vectors = noteVectors(refreshed);
  const byPath = new Map(notes.map((note) => [note.path, note]));
  // ponytail: built on every run (about 74 ms on 684 notes), never cached; it shows only on a vault where it sits next to the walk.
  const terms = termIndex([...vectors.keys()].map((path) => [path, termDoc(byPath.get(path)!.text)] as const));
  return scoreSearch(query, text, vectors, terms, { limit }).map(({ id, score, cosine }) => {
    const note = byPath.get(id)!;
    const entry = index.entries[note.digest]!;
    const passages = entry.passages.map((passage) => decodeInt8(passage, EMBED_RECIPE.dims) ?? new Float32Array(EMBED_RECIPE.dims));
    const best = bestPassage(query, passages) ?? { index: 0, cosine };
    // The passage text is rebuilt from the note, in the order the passages were embedded.
    const text = passagesOf(note.text)[best.index] ?? "";
    return { path: id, score: round(score), cosine: round(cosine), passage: { index: best.index, cosine: round(best.cosine), text } };
  });
};

export const searchVault = async (options: SearchOptions): Promise<SearchOutput> => {
  const refreshed = await refreshIndex({ ...options, name: basename(options.root) });
  const empty: SearchOutput = {
    query: options.query,
    vault: options.root,
    hits: [],
    pending: refreshed.pending,
    notes: refreshed.notes.length,
    embedded: refreshed.embedded,
    failed: refreshed.failed,
  };
  if (refreshed.aborted) return empty;
  // The pool failed mid-pass, and it is the pool the query would be embedded on: there is no answer to give.
  if (refreshed.stopped) throw new Error(stoppedLine(refreshed));
  // Nothing indexed (another writer has the vault and has made nothing yet): there is nothing to rank, so no model to load.
  if (!refreshed.notes.some((note) => refreshed.index.entries[note.digest])) return empty;
  // With nothing embedded this run the pool does not exist yet: the query alone starts one worker.
  const embedder: Embedder = options.embedderFor(1);
  // A stop while the model loads for the query closes the embedder, so the load ends and the stop is heard.
  const unlisten = closeOnAbort(embedder, options.signal);
  try {
    await embedder.ready();
    const words = options.query.trim();
    const [query] = await embedder.embed([words]);
    return { ...empty, hits: rank(query!, words, refreshed, options.limit) };
  } finally {
    unlisten();
  }
};

/** Readable text for a terminal. */
export const formatText = (output: SearchOutput): string => {
  const lines: string[] = [];
  if (output.hits.length === 0) lines.push(output.pending > 0 ? "No notes are indexed yet." : "No notes found.");
  output.hits.forEach((hit, index) => {
    lines.push(`${index + 1}. ${hit.path}   score ${hit.score.toFixed(2)}, cosine ${hit.cosine.toFixed(2)}`);
    const text = hit.passage.text.replace(/\s+/g, " ").trim();
    lines.push(`     passage ${hit.passage.index + 1}: ${text.length > 200 ? `${text.slice(0, 200)}...` : text}`);
  });
  if (output.pending > 0) lines.push(`pending: ${output.pending} notes have no vector yet.`);
  return `${lines.join("\n")}\n`;
};
