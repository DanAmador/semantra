import { recipeId } from "./recipe";
import {
  CORRUPT_FILE_PATTERN,
  emptyVectorIndex,
  ENTRY_MAX_AGE_MS,
  INDEX_DIR,
  INDEX_GITIGNORE,
  MARKER_FILE_PATTERN,
  MARKER_STALE_MS,
  markerFileName,
  markerIsFresh,
  mergeDelta,
  missingAfterSave,
  parseMarker,
  parseVectorIndex,
  pruneVectorIndex,
  serializeVectorIndex,
  STALE_MARKER_FILE_PATTERN,
  VECTORS_FILE_PATTERN,
  vectorsFileName,
  type IndexMarker,
  type VectorEntry,
  type VectorIndex,
} from "./vectorIndex";

/**
 * The index file's rules with IO (ticket 026, built once for both writers in 031): `<vault>/.semantra/vectors-<id>.json`
 * and its advisory marker `indexing-<id>.json`. The module only calls the {@link IndexFs} it is handed, so it stays pure
 * and has no IO of its own: the CLI hands it `node:fs` (`packages/cli/src/indexFile.ts`), the Obsidian plugin
 * hands it Node's `fs` under the vault (`packages/obsidian-plugin/src/host/vectorIndexFile.ts`). One copy of rules that
 * were hard to get right (a torn file, a rename that a scanner refuses, two writers, a marker that went stale).
 *
 * There is no lock. A save reads the file fresh, adds only what this writer made or touched, replaces the file by
 * rename and reads it back, saving again when an entry of its own went missing: entries never change and equal digests
 * are equal bytes, so a lost race costs a re-embed on the next run and never a wrong vector.
 */

/**
 * What a stat says of a file. `ino` tells one file from the file that replaced it: a rename always changes it, while a
 * filesystem with coarse timestamps (HFS+, FAT, many network shares) can give the replacement the same size and time.
 * Absent where the fs reports none; two files without it are told apart by size and time alone.
 */
export interface FileStat {
  size: number;
  mtimeMs: number;
  ino?: number;
}

/** The parts of `node:fs/promises` this file uses, so a test can hand in a spy or a flaky disk. */
export interface IndexFs {
  readFile(path: string, encoding: "utf8"): Promise<string>;
  writeFile(path: string, data: string, options?: { flag?: string }): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
  mkdir(path: string, options: { recursive: true }): Promise<unknown>;
  stat(path: string): Promise<FileStat>;
  readdir(path: string): Promise<string[]>;
}

export interface IndexEnv {
  fs: IndexFs;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  pid: number;
  host: string;
  /** Whether a process of this machine still runs: a marker whose owner is gone is stale at once. */
  isAlive: (pid: number) => boolean;
}

/** The `code` of a Node-style error (`ENOENT`, `EEXIST`), whatever the fs under it. */
export const errorCode = (error: unknown): string | undefined => (error as { code?: string } | null)?.code;
const codeOf = errorCode;

export interface IndexPaths {
  id: string;
  dir: string;
  vectors: string;
  marker: string;
  /** A file of the index folder, by name: the folder's path and the name, joined as the adapter's platform does. */
  file(name: string): string;
}

/** Joins with `/`, which Node's fs takes on every platform, Windows included. */
const slashJoin = (...parts: string[]): string => parts.join("/");

/** The index folder's paths under a vault root. `join` is the platform's (`node:path`'s); `/` when not given. */
export const indexPaths = (root: string, join: (...parts: string[]) => string = slashJoin, id: string = recipeId()): IndexPaths => ({
  id,
  dir: join(root, INDEX_DIR),
  vectors: join(root, INDEX_DIR, vectorsFileName(id)),
  marker: join(root, INDEX_DIR, markerFileName(id)),
  file: (name) => join(root, INDEX_DIR, name),
});

/** The folder and its one-line `.gitignore`, made by a writer about to write, never by a read. */
const ensureDir = async (paths: IndexPaths, env: IndexEnv): Promise<void> => {
  await env.fs.mkdir(paths.dir, { recursive: true });
  try {
    await env.fs.writeFile(paths.file(".gitignore"), INDEX_GITIGNORE, { flag: "wx" });
  } catch (error) {
    if (codeOf(error) !== "EEXIST") throw error;
  }
};

/** A file's size and modification time, or `null` when it is not there (or cannot be read). */
export const statFile = async (path: string, env: IndexEnv): Promise<FileStat | null> => {
  try {
    return await env.fs.stat(path);
  } catch {
    return null;
  }
};
const statOrNull = statFile;

/** What reading the file found. */
export type ReadOutcome =
  | { kind: "missing"; corrupt?: boolean }
  | { kind: "ok"; index: VectorIndex }
  /** Another recipe's header, or a format above this build's: never read and never overwritten. */
  | { kind: "foreign"; why: "format" | "recipe" }
  /** Not whole JSON, and its size or time moved while we waited: someone is writing it. */
  | { kind: "busy" };

/** A file that will not parse is read again this many times, this far apart, before it is called corrupt. */
const TORN_RETRIES = 3;
const TORN_PAUSE_MS = 200;

/**
 * The index file. A file that will not parse is retried three times over about 600 ms. If its size and
 * modification time (and file identity) did not change meanwhile it is corrupt: it is renamed to `vectors-<id>.json.corrupt`
 * and the caller starts clean. If they changed, someone is writing it (`busy`).
 */
export const readIndex = async (paths: IndexPaths, env: IndexEnv): Promise<ReadOutcome> => {
  const before = await statOrNull(paths.vectors, env);
  for (let attempt = 0; ; attempt += 1) {
    let text: string;
    try {
      text = await env.fs.readFile(paths.vectors, "utf8");
    } catch (error) {
      if (codeOf(error) === "ENOENT") return { kind: "missing" };
      throw error;
    }
    const parsed = parseVectorIndex(text);
    if (parsed.kind === "ok") return { kind: "ok", index: parsed.index };
    if (parsed.kind === "foreign") return { kind: "foreign", why: parsed.why };
    if (attempt === TORN_RETRIES) break;
    await env.sleep(TORN_PAUSE_MS);
  }
  const after = await statOrNull(paths.vectors, env);
  if (!after) return { kind: "missing" };
  if (before && before.size === after.size && before.mtimeMs === after.mtimeMs && before.ino === after.ino) {
    await env.fs.rename(paths.vectors, `${paths.vectors}.corrupt`).catch(() => undefined);
    return { kind: "missing", corrupt: true };
  }
  return { kind: "busy" };
};

/** Windows can refuse a rename while a scanner holds the file; these are worth another try. */
const RETRY_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);
const RENAME_BUDGET_MS = 1000;

/** Renames over `to`, retrying with backoff for about a second. `false` when it never went through. */
const renameOver = async (from: string, to: string, env: IndexEnv): Promise<boolean> => {
  const deadline = env.now() + RENAME_BUDGET_MS;
  for (let delay = 20; ; delay *= 2) {
    try {
      await env.fs.rename(from, to);
      return true;
    } catch (error) {
      if (!RETRY_CODES.has(codeOf(error) ?? "")) throw error;
      if (env.now() + delay > deadline) return false;
      await env.sleep(delay);
    }
  }
};

export type SaveResult =
  /** The file holds this run's entries, except `lost`: a rename by another writer overwrote them three times over. */
  | { status: "saved"; lost: string[] }
  /** Nothing was written; the caller keeps its entries for the next checkpoint. */
  | { status: "skipped"; why: "foreign" | "busy" | "rename" };

const SAVE_TRIES = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A temp file's name next to `target`: the writer's first word (a plugin names itself by its manifest id, so the local and the
 * store edition differ), the process and a token of this one write. Two saves of one process, one pid and one writer name
 * (a plugin reloaded in the middle of a save, or two copies of it) never write the same temp file, and one never renames away the
 * other's. The token is only a name: nothing reads it back.
 */
const tempName = (target: string, writer: string, env: IndexEnv): string =>
  `${target}.${writer.split(" ")[0]}-${env.pid}-${env.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.tmp`;

/**
 * Saves `delta`, the entries this writer made or touched, into the file: read it fresh, merge, prune,
 * write a temp file in the same folder, rename it over the file, read it back, and save again (up to
 * three times) when an entry of `delta` is missing. It never writes its whole in-memory copy, which would
 * bring pruned entries back.
 */
export const saveIndex = async (
  paths: IndexPaths,
  env: IndexEnv,
  writer: string,
  delta: Readonly<Record<string, VectorEntry>>,
): Promise<SaveResult> => {
  await ensureDir(paths, env);
  let pending: Readonly<Record<string, VectorEntry>> = delta;
  let lost: string[] = [];
  for (let attempt = 1; attempt <= SAVE_TRIES; attempt += 1) {
    const read = await readIndex(paths, env);
    if (read.kind === "foreign") return { status: "skipped", why: "foreign" };
    if (read.kind === "busy") return { status: "skipped", why: "busy" };
    const base = read.kind === "ok" ? read.index : emptyVectorIndex(writer);
    const merged = pruneVectorIndex(mergeDelta(base, pending, writer), env.now(), ENTRY_MAX_AGE_MS);
    const temp = tempName(paths.vectors, writer, env);
    let renamed = false;
    try {
      // The write is inside the try: a full disk can leave part of the temp file behind, and it goes too.
      await env.fs.writeFile(temp, serializeVectorIndex(merged));
      renamed = await renameOver(temp, paths.vectors, env);
    } finally {
      if (!renamed) await env.fs.unlink(temp).catch(() => undefined);
    }
    if (!renamed) return { status: "skipped", why: "rename" };
    const back = await readIndex(paths, env);
    lost = missingAfterSave(Object.keys(pending), back.kind === "ok" ? back.index : emptyVectorIndex(writer));
    if (lost.length === 0) break;
    pending = Object.fromEntries(lost.map((digest) => [digest, delta[digest]!]));
  }
  await sweep(paths, env).catch(() => undefined);
  return { status: "saved", lost };
};

/** Whether another recipe's marker is dead: its last beat is older than a minute (the stale rule a claim uses), or, when it will not parse, so is its file. */
const markerIsDead = async (path: string, stat: FileStat, env: IndexEnv): Promise<boolean> => {
  try {
    const marker = parseMarker(await env.fs.readFile(path, "utf8"));
    return marker ? !markerIsFresh(marker, env.now()) : env.now() - stat.mtimeMs >= MARKER_STALE_MS;
  } catch {
    return false;
  }
};

/** How old a leftover file must be before the sweep clears it; `undefined` for a file the sweep does not own (a marker has its own rule). */
const sweepAge = (name: string): number | undefined => {
  if (VECTORS_FILE_PATTERN.test(name) || CORRUPT_FILE_PATTERN.test(name)) return ENTRY_MAX_AGE_MS;
  if (name.endsWith(".tmp") || STALE_MARKER_FILE_PATTERN.test(name)) return DAY_MS;
  return undefined;
};

/**
 * Clears what no writer needs any more: the files of other recipes that no writer touched for 30 days, the `.corrupt` files
 * a reader set aside (of any recipe) once they are as old, temp files and the `.stale-` files of a marker takeover that a dead
 * writer left once they are a day old, and another recipe's marker whose beat stopped. Never the recipe's own file or marker.
 */
const sweep = async (paths: IndexPaths, env: IndexEnv): Promise<void> => {
  const own = new Set([vectorsFileName(paths.id), markerFileName(paths.id)]);
  for (const name of await env.fs.readdir(paths.dir)) {
    if (own.has(name)) continue;
    const isMarker = MARKER_FILE_PATTERN.test(name);
    const maxAge = sweepAge(name);
    if (maxAge === undefined && !isMarker) continue;
    const stat = await statOrNull(paths.file(name), env);
    if (!stat) continue;
    const clear = isMarker ? await markerIsDead(paths.file(name), stat, env) : env.now() - stat.mtimeMs > maxAge!;
    if (clear) await env.fs.unlink(paths.file(name)).catch(() => undefined);
  }
};

/** The marker as it lies on disk: parsed (or `null` when it will not parse) and its modification time. */
const readMarker = async (paths: IndexPaths, env: IndexEnv): Promise<{ marker: IndexMarker | null; mtimeMs: number } | null> => {
  try {
    const text = await env.fs.readFile(paths.marker, "utf8");
    const stat = await statOrNull(paths.marker, env);
    return { marker: parseMarker(text), mtimeMs: stat?.mtimeMs ?? env.now() };
  } catch (error) {
    if (codeOf(error) === "ENOENT") return null;
    throw error;
  }
};

/**
 * Whether what lies at the marker's path means someone is embedding right now: a beat in the last minute
 * (a file that will not parse, which is one being written, counts by its modification time), and its
 * owner not known to be gone. Correctness never depends on this answer.
 */
const isHeld = (held: { marker: IndexMarker | null; mtimeMs: number }, env: IndexEnv): boolean => {
  if (!held.marker) return env.now() - held.mtimeMs < 5_000;
  if (held.marker.host === env.host && !env.isAlive(held.marker.pid)) return false;
  return markerIsFresh(held.marker, env.now());
};

/** A marker this process holds. */
export interface MarkerHandle {
  /** Records progress. `false` when the marker is no longer ours (we stalled and another writer took it over); the pass goes on, and stops beating. */
  beat(done: number, total: number): Promise<boolean>;
  /** Removes the marker, if it is still ours. */
  release(): Promise<void>;
  /**
   * Whether `marker` is the one this handle made, by its whole identity (writer, process, machine and the time it was
   * made), never by the process alone: a second copy of the plugin in one Obsidian process shares the pid.
   */
  owns(marker: IndexMarker): boolean;
}

export type Claim =
  | { status: "claimed"; handle: MarkerHandle }
  /** Someone else's marker is fresh: do not start a pass. `marker` is theirs, when it could be read. */
  | { status: "busy"; marker: IndexMarker | null };

const CLAIM_ROUNDS = 4;

/** Who made a marker: the same writer's later beats keep it, a takeover does not. */
const identity = (marker: IndexMarker | null): string => (marker ? `${marker.host}:${marker.pid}:${marker.since}` : "unreadable");

/**
 * Makes the marker with the `wx` flag, so of two writers that start together only one gets it. A beat
 * older than 60 seconds is stale: a writer takes a stale marker over by renaming it aside first (only one
 * rename succeeds), then making its own with `wx`. Any fresh marker means do not start an embed pass.
 */
export const claimMarker = async (paths: IndexPaths, env: IndexEnv, writer: string): Promise<Claim> => {
  await ensureDir(paths, env);
  const mine = (): IndexMarker => ({ writer, pid: env.pid, host: env.host, since: env.now(), beat: env.now(), done: 0, total: 0 });
  for (let round = 0; round < CLAIM_ROUNDS; round += 1) {
    const marker = mine();
    try {
      await env.fs.writeFile(paths.marker, JSON.stringify(marker), { flag: "wx" });
      return { status: "claimed", handle: handleFor(paths, env, marker) };
    } catch (error) {
      if (codeOf(error) !== "EEXIST") throw error;
    }
    const held = await readMarker(paths, env);
    if (!held) continue;
    if (isHeld(held, env)) return { status: "busy", marker: held.marker };
    // Stale: rename it aside. Of several writers that see it stale, one rename succeeds.
    const aside = `${paths.marker}.stale-${env.pid}-${env.now()}`;
    try {
      await env.fs.rename(paths.marker, aside);
    } catch (error) {
      if (codeOf(error) === "ENOENT") continue;
      throw error;
    }
    // Another writer may have made its own marker between our read and our rename, and we took that one.
    // Put it back (with `wx`, so a third writer's marker is never overwritten) and leave it be.
    const taken = await env.fs.readFile(aside, "utf8").catch(() => "");
    const parsed = parseMarker(taken);
    if (parsed && identity(parsed) !== identity(held.marker)) {
      await env.fs.writeFile(paths.marker, taken, { flag: "wx" }).catch(() => undefined);
      await env.fs.unlink(aside).catch(() => undefined);
      return { status: "busy", marker: parsed };
    }
    await env.fs.unlink(aside).catch(() => undefined);
  }
  return { status: "busy", marker: (await readMarker(paths, env))?.marker ?? null };
};

/** What lies at the marker's path, to the writer that made one. */
type Holder = "mine" | "theirs" | "missing" | "unreadable";

const handleFor = (paths: IndexPaths, env: IndexEnv, first: IndexMarker): MarkerHandle => {
  let marker = first;
  let lostIt = false;
  let released = false;
  // Beats and the release run one after another, so a beat still in flight cannot put the marker back after release took it away.
  let tail: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task, task);
    tail = run.catch(() => undefined);
    return run;
  };

  const owns = (other: IndexMarker): boolean =>
    other.pid === first.pid && other.since === first.since && other.host === first.host && other.writer === first.writer;

  /**
   * Only a parsed marker with another identity is someone else's. A missing one may be a rival's takeover
   * attempt that renamed ours aside and is about to put it back, and one that will not parse may be a
   * write in progress: neither means the marker is lost.
   */
  const holder = async (): Promise<Holder> => {
    let held: Awaited<ReturnType<typeof readMarker>>;
    try {
      held = await readMarker(paths, env);
    } catch {
      return "unreadable";
    }
    if (!held) return "missing";
    if (!held.marker) return "unreadable";
    return owns(held.marker) ? "mine" : "theirs";
  };

  const beat = async (done: number, total: number): Promise<boolean> => {
    if (lostIt) return false;
    if (released) return true;
    const where = await holder();
    if (where === "theirs") {
      lostIt = true;
      return false;
    }
    if (where === "unreadable") return true;
    marker = { ...marker, beat: env.now(), done, total };
    if (where === "missing") {
      // Made again with `wx`, so a rival that puts our old marker back at the same moment loses to one of the two, never both.
      await env.fs.writeFile(paths.marker, JSON.stringify(marker), { flag: "wx" }).catch(() => undefined);
      return true;
    }
    const temp = tempName(paths.marker, marker.writer, env);
    try {
      await env.fs.writeFile(temp, JSON.stringify(marker));
      await env.fs.rename(temp, paths.marker);
    } catch {
      // A beat that fails is skipped; the next one tries again, and a missed minute only makes the marker stale.
      await env.fs.unlink(temp).catch(() => undefined);
    }
    return true;
  };

  return {
    owns,
    beat: (done, total) => inTurn(() => beat(done, total)),
    release: () =>
      inTurn(async () => {
        released = true;
        if (!lostIt && (await holder()) === "mine") await env.fs.unlink(paths.marker).catch(() => undefined);
      }),
  };
};

/** The marker now at the path, for a reader that waits (`--wait`) or reports. `null` when there is none or it is stale. */
export const currentMarker = async (paths: IndexPaths, env: IndexEnv): Promise<IndexMarker | null> => {
  const held = await readMarker(paths, env).catch(() => null);
  return held && isHeld(held, env) ? held.marker ?? { writer: "unknown", pid: 0, host: "", since: held.mtimeMs, beat: held.mtimeMs, done: 0, total: 0 } : null;
};
