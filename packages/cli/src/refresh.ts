import { setInterval } from "node:timers";

import {
  checkFreshness,
  embeddableNotes,
  emptyVectorIndex,
  encodeInt8,
  MARKER_BEAT_MS,
  meanNormalised,
  passagesOf,
  SAVE_EVERY_MS,
  touchEntries,
  type EmbeddableNote,
  type VectorEntry,
  type VectorIndex,
} from "@semantra/core";

import { closeOnAbort, EmbedPoolError, type Embedder } from "./embedPool";
import { claimMarker, currentMarker, readIndex, saveIndex, type IndexEnv, type IndexPaths, type MarkerHandle } from "./indexFile";
import { readSnapshot, type VaultSnapshot } from "./vault";

/**
 * Brings the shared index up to date with the vault (ticket 026): every note's digest, the digests with
 * no entry embedded on a pool of workers, the file saved every 15 seconds, on SIGINT and SIGTERM and at the
 * end, the advisory marker beating while a pass runs. A fresh marker from anyone else means do not start
 * a pass: the answer is what the index holds, with `pending: N`, or, with `wait`, a wait for it to clear.
 */

/** Workers for an index pass. About 780 MB each; 4 is where the pool stops scaling (ticket 024). */
const POOL_SIZE = 4;
/** A worker is worth starting for about this many passages. */
const PASSAGES_PER_WORKER = 8;

export interface RefreshOptions {
  /** The vault folder (already walked up to the folder that holds `.obsidian`). */
  root: string;
  /** The vault's name: its folder's. */
  name: string;
  /** The vault as already read, for a verb that read it first to name a note: the refresh then does not walk the folder again. */
  snapshot?: VaultSnapshot;
  paths: IndexPaths;
  env: IndexEnv;
  /** Who is writing, for the file's `writer` field and the marker: "cli 0.1.0". */
  writer: string;
  /** The embedder of the given size, made once: the query is embedded on the same one. */
  embedderFor: (size: number) => Embedder;
  /** When someone else is embedding: wait for them instead of answering from what the index holds. */
  wait: boolean;
  /** Progress and warnings. They go to stderr, never into the answer. */
  say: (message: string) => void;
  /** Aborted by SIGINT or SIGTERM: the pass stops, saves what it made, releases its marker and returns. */
  signal?: AbortSignal;
  saveEveryMs?: number;
  beatEveryMs?: number;
  /** How often `wait` looks at the marker. */
  waitPollMs?: number;
  /** How often progress is said while a pass runs. */
  sayEveryMs?: number;
}

export interface RefreshResult {
  notes: EmbeddableNote[];
  /** The index as this run knows it: the file's entries and the ones this run made, saved or not. */
  index: VectorIndex;
  /** Notes with no vector: another writer is embedding them, or this pass was stopped. */
  pending: number;
  /** Notes whose text this run embedded (notes sharing a text count once each). */
  embedded: number;
  /** Notes the model could not embed. */
  failed: number;
  /** The pass was stopped by a signal. */
  aborted: boolean;
  /**
   * The pool of workers failed mid-pass (a worker died), in its own words: the notes it did not get to are
   * `pending`, not `failed`, and the run did not finish. `null` when the pool held.
   */
  stopped: string | null;
  /** Who held the marker when this run answered without embedding. */
  busyWith: { writer: string; done: number; total: number } | null;
}

/** The index file is one this build must not touch. */
export class IndexUnusableError extends Error {}

/** What to say when a pass ended because the pool failed: its words, then how many notes are left. */
export const stoppedLine = (result: Pick<RefreshResult, "stopped" | "pending">): string =>
  `${(result.stopped ?? "The embedding workers stopped.").replace(/\.$/, "")}. ${result.pending} notes have no vector yet; run semantra again to carry on.`;

/** The notes that have a text to embed but no entry yet. */
const lacking = (notes: readonly EmbeddableNote[], index: VectorIndex): EmbeddableNote[] =>
  notes.filter((note) => !index.entries[note.digest] && passagesOf(note.text).length > 0);

export const refreshIndex = async (options: RefreshOptions): Promise<RefreshResult> => {
  const { paths, env, writer, say } = options;
  const { files, bundle } = options.snapshot ?? (await readSnapshot(options.root, options.name));
  const notes = embeddableNotes(bundle, files);
  const result: RefreshResult = { notes, index: emptyVectorIndex(writer), pending: 0, embedded: 0, failed: 0, aborted: false, stopped: null, busyWith: null };

  for (;;) {
    options.signal?.throwIfAborted();
    // A round after a wait starts from what the file holds now.
    result.pending = 0;
    result.busyWith = null;
    const found = await readIndex(paths, env);
    if (found.kind === "foreign") {
      throw new IndexUnusableError(
        found.why === "format"
          ? `The index in ${paths.dir} was written by a newer Semantra than this one. Update semantra, or delete that folder to start again.`
          : `The index in ${paths.dir} is for another model or runtime. Delete that folder to start again.`,
      );
    }
    const index = found.kind === "ok" ? found.index : emptyVectorIndex(writer);
    result.index = index;
    const freshness = checkFreshness(index, notes.map((note) => note.digest), env.now());
    const todo = lacking(notes, index);

    if (found.kind !== "busy" && todo.length === 0) {
      // Everything has a vector. A note used more than a day ago is touched so the 30 day prune spares it.
      if (found.kind === "ok" && freshness.touch.length > 0) {
        const saved = await saveIndex(paths, env, writer, touchEntries(index, freshness.touch, env.now())).catch(() => null);
        if (saved?.status === "skipped") say(`semantra: could not update ${paths.vectors} (${saved.why}); the next run will.`);
      }
      return result;
    }

    // Something is missing. Whoever else is writing is not to be doubled.
    const claim = found.kind === "busy" ? ({ status: "busy", marker: null } as const) : await claimMarker(paths, env, writer);
    if (claim.status === "busy") {
      result.pending = todo.length;
      result.busyWith = claim.marker ? { writer: claim.marker.writer, done: claim.marker.done, total: claim.marker.total } : { writer: "another process", done: 0, total: 0 };
      if (!options.wait) {
        say(
          `semantra: pending: ${todo.length}. ${describeBusy(result.busyWith)} is embedding this vault, so this answer comes from the notes that are indexed. Run again later, or use --wait.`,
        );
        return result;
      }
      await waitForOthers(options, say);
      continue;
    }
    await runPass(options, claim.handle, result, todo, freshness.touch);
    return result;
  }
};

const describeBusy = (busy: { writer: string; done: number; total: number }): string =>
  busy.total > 0 ? `${busy.writer} (${busy.done} of ${busy.total})` : busy.writer;

/** Looks at the marker until it clears or goes stale, saying how far the other writer has got. */
const waitForOthers = async (options: RefreshOptions, say: (message: string) => void): Promise<void> => {
  const { paths, env } = options;
  const poll = options.waitPollMs ?? 1000;
  let last = "";
  for (;;) {
    options.signal?.throwIfAborted();
    const marker = await currentMarker(paths, env);
    if (!marker) return;
    const line = `semantra: waiting for ${describeBusy(marker)} to finish embedding this vault.`;
    if (line !== last) say(line);
    last = line;
    await env.sleep(poll);
  }
};

/** Embeds the notes with no entry and saves them as it goes. */
const runPass = async (
  options: RefreshOptions,
  marker: MarkerHandle,
  result: RefreshResult,
  todo: readonly EmbeddableNote[],
  touch: readonly string[],
): Promise<void> => {
  const { paths, env, writer, say, signal } = options;
  const index = result.index;
  // One text embeds once, however many notes share it.
  const byDigest = new Map<string, { note: EmbeddableNote; passages: string[]; notes: number }>();
  for (const note of todo) {
    const have = byDigest.get(note.digest);
    if (have) have.notes += 1;
    else byDigest.set(note.digest, { note, passages: passagesOf(note.text), notes: 1 });
  }
  const jobs = [...byDigest.entries()];
  const totalPassages = jobs.reduce((sum, [, job]) => sum + job.passages.length, 0);
  const size = Math.min(POOL_SIZE, Math.max(1, Math.ceil(totalPassages / PASSAGES_PER_WORKER)));

  // What is not saved yet: the touched entries and the ones this pass makes.
  const unsaved: Record<string, VectorEntry> = touchEntries(index, touch, env.now());
  let done = 0;
  let saving: Promise<void> = Promise.resolve();
  let warned = false;
  const flush = (): Promise<void> => {
    saving = saving.then(async () => {
      const batch = { ...unsaved };
      if (Object.keys(batch).length === 0) return;
      try {
        const saved = await saveIndex(paths, env, writer, batch);
        if (saved.status === "saved") {
          for (const digest of Object.keys(batch)) if (!saved.lost.includes(digest)) delete unsaved[digest];
        } else if (!warned) {
          warned = true;
          say(`semantra: could not save ${paths.vectors} (${saved.why}); keeping the vectors and trying again.`);
        }
      } catch (error) {
        if (!warned) {
          warned = true;
          say(`semantra: could not save ${paths.vectors} (${error instanceof Error ? error.message : String(error)}); keeping the vectors and trying again.`);
        }
      }
    });
    return saving;
  };

  const timers = [
    setInterval(() => void flush(), options.saveEveryMs ?? SAVE_EVERY_MS),
    setInterval(() => void marker.beat(done, jobs.length), options.beatEveryMs ?? MARKER_BEAT_MS),
    setInterval(() => say(`semantra: embedded ${done} of ${jobs.length} texts`), options.sayEveryMs ?? 10_000),
  ];
  const embedder = options.embedderFor(size);
  // Closes the embedder on a stop, also one that came before this line, so a model still loading stops loading.
  const unlisten = closeOnAbort(embedder, signal);
  let poolFailure: EmbedPoolError | null = null;
  try {
    await marker.beat(0, jobs.length);
    say(`semantra: embedding ${jobs.length} texts (${totalPassages} passages) on ${size} worker${size === 1 ? "" : "s"}`);
    // The model loads here, so a model that will not load fails the run with its own words.
    try {
      await embedder.ready();
    } catch (error) {
      if (!signal?.aborted) throw error;
      result.aborted = true;
      return;
    }
    let next = 0;
    const lane = async (): Promise<void> => {
      while (!signal?.aborted && !poolFailure) {
        const at = next;
        next += 1;
        const job = jobs[at];
        if (!job) return;
        const [digest, { passages, notes }] = job;
        try {
          const vectors = await embedder.embed(passages);
          const entry: VectorEntry = { used: env.now(), vector: encodeInt8(meanNormalised(vectors)), passages: vectors.map(encodeInt8) };
          index.entries[digest] = entry;
          unsaved[digest] = entry;
          result.embedded += notes;
        } catch (error) {
          if (signal?.aborted) return;
          if (error instanceof EmbedPoolError) {
            // The pool went, not this text: stop here and leave it, and the notes after it, pending.
            poolFailure ??= error;
            return;
          }
          // The model loaded, so this text is what it choked on: it goes without a vector and the rest go on.
          result.failed += notes;
          say(`semantra: could not embed "${job[1].note.path}": ${error instanceof Error ? error.message : String(error)}`);
        }
        done += 1;
      }
    };
    await Promise.all(Array.from({ length: size * 2 }, lane));
    result.aborted = signal?.aborted ?? false;
    result.stopped = result.aborted ? null : ((poolFailure as EmbedPoolError | null)?.message ?? null);
  } finally {
    timers.forEach(clearInterval);
    unlisten();
    // The last save, and again for any entry a rival rename took (the save itself already retries those).
    for (let attempt = 0; attempt < 3 && Object.keys(unsaved).length > 0; attempt += 1) await flush();
    if (Object.keys(unsaved).length > 0) say(`semantra: ${Object.keys(unsaved).length} vectors could not be saved; they will be made again next run.`);
    await marker.release();
    // What is still without a vector and not for the model's fault: after a stop, the notes it did not get to.
    result.pending = Math.max(0, lacking(result.notes, index).length - result.failed);
  }
};
