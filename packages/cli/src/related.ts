import { basename } from "node:path";

import { meanNormalised, passagesOf, scoreVectors, type EmbeddableNote } from "@semantra/core";

import { closeOnAbort, type Embedder } from "./embedPool";
import { notePaths, resolveNote } from "./notes";
import { refreshIndex, stoppedLine, type RefreshOptions } from "./refresh";
import { noteVectors, round } from "./search";
import { readSnapshot } from "./vault";

/**
 * `semantra related`: the notes nearest in meaning to one note. The index is brought up to date as
 * `search` brings it (`refresh.ts`), the note's own vector is read from it, and the others are scored
 * against that vector with core's `scoreVectors`, the scoring `search` and the Scene's Similar share. So
 * a vault that was indexed once answers with no model at all: only a note the index lacks is embedded.
 */

export interface RelatedHit {
  /** The note, relative to the vault, with forward slashes. */
  path: string;
  /** 0 to 1: deviations above the mean similarity over the vault's other notes, as in `search`. */
  score: number;
  /** The note's cosine to the one asked about. Hits are sorted by it. */
  cosine: number;
}

export interface RelatedOutput {
  /** The note asked about, as the path the vault knows it by. It is never one of its own hits. */
  note: string;
  vault: string;
  hits: RelatedHit[];
  /** Notes with no vector yet: above 0 only while another writer embeds, or after a stop. */
  pending: number;
  /** Notes in the vault that can be embedded. */
  notes: number;
  /** Notes this run embedded. */
  embedded: number;
  /** Notes the model could not embed. */
  failed: number;
}

export interface RelatedOptions extends Omit<RefreshOptions, "name" | "snapshot"> {
  /** What the person typed for the note: a path, the path without `.md`, or a file name. */
  note: string;
  limit: number;
}

/** The note's own vector, embedded here: the index lacks it (another writer holds the vault, and has not got to it). */
const embedNote = async (options: RelatedOptions, note: EmbeddableNote): Promise<Float32Array> => {
  // With nothing embedded this run the pool does not exist yet: this note alone starts one worker.
  const embedder: Embedder = options.embedderFor(1);
  // A stop while the model loads closes the embedder, so the load ends and the stop is heard.
  const unlisten = closeOnAbort(embedder, options.signal);
  try {
    await embedder.ready();
    return meanNormalised(await embedder.embed(passagesOf(note.text)));
  } finally {
    unlisten();
  }
};

export const relatedNotes = async (options: RelatedOptions): Promise<RelatedOutput> => {
  const name = basename(options.root);
  const snapshot = await readSnapshot(options.root, name);
  // The note is named before anything is embedded: a wrong name costs nothing, where a first pass takes minutes.
  const path = resolveNote(options.note, notePaths(snapshot.bundle));
  const refreshed = await refreshIndex({ ...options, name, snapshot });
  const answer: RelatedOutput = {
    note: path,
    vault: options.root,
    hits: [],
    pending: refreshed.pending,
    notes: refreshed.notes.length,
    embedded: refreshed.embedded,
    failed: refreshed.failed,
  };
  if (refreshed.aborted) return answer;
  // The pool failed mid-pass: the notes it did not get to have no vector, and the answer would silently lack them.
  if (refreshed.stopped) throw new Error(stoppedLine(refreshed));

  const note = refreshed.notes.find((candidate) => candidate.path === path);
  if (!note) throw new Error(`${path} is in the vault but could not be read.`);
  const vectors = noteVectors(refreshed);
  let own = vectors.get(path);
  vectors.delete(path);
  // Nothing else is indexed (another writer has the vault and has made nothing yet): there is nothing to rank, so no model to load.
  if (vectors.size === 0) return answer;
  if (!own) {
    if (passagesOf(note.text).length === 0) {
      options.say(`semantra: ${path} has no text to compare, so it has no neighbours by meaning.`);
      return answer;
    }
    own = await embedNote(options, note);
    // It was counted as waiting for its vector: it has one now.
    answer.pending = Math.max(0, answer.pending - 1);
  }
  answer.hits = scoreVectors(own, vectors, { limit: options.limit }).map(({ id, score, cosine }) => ({
    path: id,
    score: round(score),
    cosine: round(cosine),
  }));
  return answer;
};

/** Readable text for a terminal. */
export const formatRelated = (output: RelatedOutput): string => {
  const lines: string[] = [];
  if (output.hits.length === 0) lines.push(output.pending > 0 ? "No notes are indexed yet." : "No related notes found.");
  output.hits.forEach((hit, index) => {
    lines.push(`${index + 1}. ${hit.path}   score ${hit.score.toFixed(2)}, cosine ${hit.cosine.toFixed(2)}`);
  });
  if (output.pending > 0) lines.push(`pending: ${output.pending} notes have no vector yet.`);
  return `${lines.join("\n")}\n`;
};
