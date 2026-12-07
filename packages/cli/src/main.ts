import { promises as fsp } from "node:fs";
import { basename } from "node:path";

import { EMBED_RECIPE } from "@semantra/core";

import type { EmbedProgress } from "../../web/src/entities/query/lib/importedConnector/embedProgress";

import { HELP, parseArgs, VERSION } from "./args";
import { createEmbedPool, type Embedder } from "./embedPool";
import { formatLinks, formatTagged } from "./graph";
import { linksOfNote, notesWithTag } from "./graphVerbs";
import { indexPaths, type IndexEnv } from "./indexFile";
import { cacheRoot } from "./modelCache";
import { NoteNameError } from "./notes";
import { refreshIndex, stoppedLine } from "./refresh";
import { formatRelated, relatedNotes } from "./related";
import { formatText, searchVault } from "./search";
import { findVaultRoot } from "./vault";


/**
 * The command's logic, with everything it touches handed in so the tests drive it with a fixture vault and
 * a fake embedder. `bin.ts` is the entry that hands in the real process.
 */
export interface Deps {
  stdout: { write(text: string): unknown };
  stderr: { write(text: string): unknown };
  /** Whether stdout is a terminal: JSON is the default when it is not. */
  stdoutIsTTY: boolean;
  cwd: string;
  env: NodeJS.ProcessEnv;
  index: IndexEnv;
  /** Makes an embedder of `size` workers. The real one is the pool of worker threads. */
  makeEmbedder: (size: number, say: (message: string) => void) => Embedder;
  signal?: AbortSignal;
  /** Test knobs for how often things happen. */
  timing?: { saveEveryMs?: number; beatEveryMs?: number; waitPollMs?: number; sayEveryMs?: number };
}

const WRITER = `cli ${VERSION}`;

/** The model library's own progress, as a line or two on stderr. */
const progressSayer = (say: (message: string) => void): ((progress: EmbedProgress) => void) => {
  let loading = false;
  let lastPercent = -10;
  return (progress) => {
    if (progress.kind === "loading" && !loading) {
      loading = true;
      say("semantra: loading the model");
    } else if (progress.kind === "download" && progress.total > 0) {
      const percent = Math.floor((progress.loaded / progress.total) * 100);
      if (percent >= lastPercent + 10) {
        lastPercent = percent;
        say(`semantra: downloading the model (${Math.round(progress.total / 1e6)} MB, once): ${percent}%`);
      }
    }
  };
};

/** The real embedder: a pool of worker threads, `embed.worker.mjs` beside this file. */
export const realEmbedder =
  (env: NodeJS.ProcessEnv, workerUrl: URL) =>
  (size: number, say: (message: string) => void): Embedder =>
    createEmbedPool({
      size,
      cacheRoot: cacheRoot(env),
      model: { model: EMBED_RECIPE.model, dtype: EMBED_RECIPE.dtype, revision: EMBED_RECIPE.revision },
      workerUrl,
      onProgress: progressSayer(say),
    });

/** Runs a command line. Returns the exit code: 0 answered, 1 failed (or an index run the workers' death left unfinished), 2 the command line is wrong (or names no one note), 130 stopped. */
export const run = async (argv: readonly string[], deps: Deps): Promise<number> => {
  const say = (message: string) => void deps.stderr.write(`${message}\n`);
  const command = parseArgs(argv);
  if (command.kind === "help") {
    deps.stdout.write(HELP);
    return 0;
  }
  if (command.kind === "version") {
    deps.stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (command.kind === "error") {
    say(`semantra: ${command.message}`);
    say("Try: semantra --help");
    return 2;
  }

  const start = command.options.vault ?? deps.cwd;
  const asJson = command.options.json ?? !deps.stdoutIsTTY;
  /** The answer, as JSON or as the text the verb prints for a terminal. */
  const print = <T>(output: T, text: (output: T) => string) => void deps.stdout.write(asJson ? `${JSON.stringify(output, null, 2)}\n` : text(output));
  try {
    if (!(await fsp.stat(start).then((stat) => stat.isDirectory(), () => false))) {
      say(`semantra: the vault folder ${start} does not exist.`);
      return 1;
    }
    const root = await findVaultRoot(start);
    let embedder: Embedder | null = null;
    // 1 when the workers died mid-pass: the index run did not finish, and the line above says how far it got.
    let unfinished = false;
    const embedderFor = (size: number): Embedder => (embedder ??= deps.makeEmbedder(size, say));
    const common = {
      root,
      paths: indexPaths(root),
      env: deps.index,
      writer: WRITER,
      embedderFor,
      wait: command.options.wait,
      say,
      ...(deps.signal ? { signal: deps.signal } : {}),
      ...deps.timing,
    };
    try {
      if (command.kind === "search") {
        print(await searchVault({ ...common, query: command.query, limit: command.options.limit }), formatText);
      } else if (command.kind === "related") {
        print(await relatedNotes({ ...common, note: command.note, limit: command.options.limit }), formatRelated);
      } else if (command.kind === "links") {
        print(await linksOfNote({ root, note: command.note, relations: command.options.relations, direction: command.options.direction }), formatLinks);
      } else if (command.kind === "tag") {
        const tagged = await notesWithTag({ root, tag: command.tag, exact: command.options.exact });
        print(tagged, formatTagged);
        // A tag no note carries is an answer, not a mistake; the line is there so a typo does not pass for an empty tag.
        if (tagged.notes.length === 0) say(`semantra: no note in this vault carries the tag ${tagged.tag}.`);
      } else {
        const refreshed = await refreshIndex({ ...common, name: basename(root) });
        const summary = { vault: root, notes: refreshed.notes.length, embedded: refreshed.embedded, pending: refreshed.pending, failed: refreshed.failed };
        print(summary, (it) => `${it.notes} notes. Embedded ${it.embedded} this run. ${it.pending} pending. ${it.failed} failed.\n`);
        if (refreshed.stopped) {
          say(`semantra: ${stoppedLine(refreshed)}`);
          unfinished = true;
        }
      }
    } finally {
      await (embedder as Embedder | null)?.close();
    }
    return deps.signal?.aborted ? 130 : unfinished ? 1 : 0;
  } catch (error) {
    if (deps.signal?.aborted) return 130;
    if (error instanceof NoteNameError) {
      // The command line names no one note: what it might have meant goes to stderr, and, as JSON, to stdout.
      say(`semantra: ${error.message}`);
      for (const candidate of error.candidates) say(`  ${candidate}`);
      if (asJson) deps.stdout.write(`${JSON.stringify({ error: error.message, candidates: error.candidates }, null, 2)}\n`);
      return 2;
    }
    say(`semantra: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
};
