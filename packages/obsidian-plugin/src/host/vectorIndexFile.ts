// packages/obsidian-plugin/src/host/vectorIndexFile.ts
import {
  claimMarker,
  currentMarker,
  indexPaths,
  readIndex,
  saveIndex,
  statFile,
  type FileStat,
  type IndexEnv,
  type IndexMarker,
  type MarkerHandle,
  type VectorIndex,
} from "@semantra/core";

import type { HostVectorChange, HostVectorClaim, HostVectorIndex, HostVectorRead, HostVectorSave } from "../../../web/src/shared/host/hostPort";

/**
 * The plugin's half of the shared vector index (tickets 026 and 031): `<vault>/.semantra/vectors-<id>.json` and its
 * marker, which the CLI reads and writes too. The rules are core's `indexStore.ts`, the same module the CLI calls; what
 * this file adds is what only the app inside Obsidian needs:
 *
 * - the files and the process are HANDED IN (`env`), so a test can use a temp folder; the plugin hands in Obsidian's
 *   own vault adapter (`vaultIndexEnv.ts`);
 * - the parsed file is kept and parsed again only when its size or modification time moved, so a vault snapshot after
 *   every edit costs a stat, not a parse;
 * - a poll of the two files' sizes and times (every 3 seconds, only while something listens) that tells the app when
 *   another writer saved or its marker came, went or moved, and does not tell it about our own saves;
 * - the gate: in the public edition `enabled` is `settings.similar !== "off"`. While it is false a read finds nothing, a
 *   save and a claim do nothing, and no folder is made, so a "no" leaves the vault without a `.semantra/` folder.
 *
 * Imports no Obsidian runtime and no Node module, so the suite runs it DOM-free.
 */

export const POLL_MS = 3000;

export interface VectorIndexFileOptions {
  /** The vault's root in the paths `env.fs` takes: empty for Obsidian's adapter, a folder on disk in the tests. */
  root: string;
  env: IndexEnv;
  /**
   * Who is writing, for the file's `writer` field and the marker: the plugin's manifest id and version, `semantra-local 0.1.0`.
   * The first word names this instance's temp files, so the local and the store edition (both enabled in one vault, one
   * Obsidian process, one pid) never write the same one.
   */
  writer: string;
  /** Whether the index may be read and written now. Absent: always (the local edition). */
  enabled?: () => boolean;
  /** Joins path parts as the platform does. Absent: `/`. */
  join?: (...parts: string[]) => string;
  pollMs?: number;
  /** Runs `tick` every `ms` and returns how to stop. Absent: `setInterval`. Tests hand in their own, and wait on the promise `tick` gives. */
  every?: (tick: () => Promise<void>, ms: number) => () => void;
}

export interface VectorIndexFile extends HostVectorIndex {
  /** The plugin unloads: stops the poll and removes the marker if we hold it. */
  dispose(): void;
}

/** `ino` is part of the key: a rename always changes it, and a replacement on a coarse-time filesystem can keep the old size and time. */
const keyOf = (stat: FileStat | null): string => (stat ? `${stat.size}:${stat.mtimeMs}:${stat.ino ?? ""}` : "none");
const markerKeyOf = (marker: IndexMarker | null): string => (marker ? `${marker.host}:${marker.pid}:${marker.since}:${marker.done}:${marker.total}` : "none");
const everySetInterval = (tick: () => Promise<void>, ms: number): (() => void) => {
  const id = window.setInterval(() => void tick(), ms);
  return () => window.clearInterval(id);
};

/**
 * The vault's folder on disk, or null when Obsidian runs on an adapter with none (a mobile build: both manifests are
 * desktop only, so this is a guard). `getBasePath` is on `FileSystemAdapter`; this does not import its class.
 */
export const vaultRoot = (adapter: unknown): string | null => {
  const base = (adapter as { getBasePath?: () => string } | null)?.getBasePath;
  if (typeof base !== "function") return null;
  const root = base.call(adapter);
  return typeof root === "string" && root !== "" ? root : null;
};

export const createVectorIndexFile = (options: VectorIndexFileOptions): VectorIndexFile => {
  const { env, writer } = options;
  const enabled = options.enabled ?? (() => true);
  const paths = indexPaths(options.root, options.join);
  const every = options.every ?? everySetInterval;

  // The file as last parsed, with the size and time it had before it was read.
  let cache: { key: string; index: VectorIndex } | null = null;
  // What the poll compares with: the files as the app last saw them (read, or noticed by the poll).
  let seenFile: string | undefined;
  let seenMarker: string | undefined;
  // The file as our own last save left it: not a change by someone else.
  let ownFile: string | undefined;
  let mine: MarkerHandle | null = null;
  // A claim in flight has made the marker but not yet been handed its handle: until it is, the marker is not known to be ours.
  let claiming: Promise<unknown> | null = null;
  // Our own saves in flight. The poll waits for them, since the file is ours until the save has recorded it as such.
  let savesInFlight = 0;

  const read = async (): Promise<HostVectorRead> => {
    if (!enabled()) return { kind: "missing" };
    try {
      const stat = await statFile(paths.vectors, env);
      const key = keyOf(stat);
      seenFile = key;
      if (!stat) {
        cache = null;
        return { kind: "missing" };
      }
      if (cache?.key === key) return { kind: "ok", index: cache.index };
      const found = await readIndex(paths, env);
      if (found.kind === "ok") {
        cache = { key, index: found.index };
        return { kind: "ok", index: found.index };
      }
      cache = null;
      if (found.kind === "missing") return { kind: "missing" };
      return { kind: "unavailable", why: found.kind === "foreign" ? "foreign" : "busy" };
    } catch (error) {
      console.warn("Semantra: the vector index could not be read.", error);
      return { kind: "unavailable", why: "busy" };
    }
  };

  const saveNow = async (delta: Parameters<HostVectorIndex["save"]>[0]): Promise<HostVectorSave> => {
    if (!enabled()) return { status: "skipped", why: "off" };
    const result = await saveIndex(paths, env, writer, delta);
    if (result.status === "saved") {
      // The next read parses the file again (it holds the other writer's entries too); the poll skips this write.
      cache = null;
      ownFile = keyOf(await statFile(paths.vectors, env));
    }
    return result;
  };
  // Saves of this instance run one after another, so a checkpoint and a touch of old entries do not both rewrite the file at
  // once (each save has its own temp file, so they could not tear each other's, but the second would only find the first's
  // entries missing in its read-back). Other writers, and a second copy of the plugin, are the read-back's.
  let saving: Promise<unknown> = Promise.resolve();
  const save = (delta: Parameters<HostVectorIndex["save"]>[0]): Promise<HostVectorSave> => {
    savesInFlight += 1;
    const run = saving.then(() => saveNow(delta));
    saving = run.catch(() => undefined);
    return run.finally(() => {
      savesInFlight -= 1;
    });
  };

  /**
   * The fresh marker of another writer. Our own is not "others", and it is told by its whole identity (writer, process,
   * machine and the time it was made), never by the process: a second copy of the plugin in this Obsidian process, or an
   * instance from before a reload that is still unwinding, has our pid and is another writer.
   */
  const lookUpOthers = async (): Promise<IndexMarker | null> => {
    if (!enabled()) return null;
    try {
      await claiming;
      const marker = await currentMarker(paths, env);
      return marker && mine?.owns(marker) ? null : marker;
    } catch {
      return null;
    }
  };
  // What the app asks for, it has seen: the poll tells it only what came after.
  const others = async (): Promise<IndexMarker | null> => {
    const marker = await lookUpOthers();
    seenMarker = markerKeyOf(marker);
    return marker;
  };

  const claim = async (): Promise<HostVectorClaim> => {
    // A claim makes the folder, so a host whose Similar is off makes none.
    if (!enabled()) return { status: "busy", marker: null };
    if (mine) return { status: "claimed" };
    const running = claimMarker(paths, env, writer);
    claiming = running.catch(() => undefined);
    try {
      const result = await running;
      if (result.status === "claimed") {
        mine = result.handle;
        return { status: "claimed" };
      }
      return { status: "busy", marker: result.marker };
    } finally {
      claiming = null;
    }
  };

  const listeners = new Set<(change: HostVectorChange) => void>();
  let stopPolling: (() => void) | null = null;
  let polling = false;

  const tick = async (): Promise<void> => {
    // Not while one of our own saves or claims is under way: the file and the marker are then half ours, and the poll would report
    // the save's rename (before the save recorded it as its own) as another writer's.
    if (polling || savesInFlight > 0 || claiming || listeners.size === 0 || !enabled()) return;
    polling = true;
    try {
      const fileKey = keyOf(await statFile(paths.vectors, env));
      const marker = await lookUpOthers();
      const markerKey = markerKeyOf(marker);
      // The first look only sets what later looks compare with, for a file or marker the app has not asked about.
      const fileChanged = seenFile !== undefined && fileKey !== seenFile && fileKey !== ownFile;
      const markerChanged = seenMarker !== undefined && markerKey !== seenMarker;
      seenFile = fileKey;
      seenMarker = markerKey;
      if (fileChanged || markerChanged) for (const listener of [...listeners]) listener({ file: fileChanged, others: marker });
    } catch (error) {
      console.warn("Semantra: the vector index folder could not be looked at.", error);
    } finally {
      polling = false;
    }
  };

  return {
    read,
    save,
    others,
    claim,
    beat: async (done, total) => {
      await mine?.beat(done, total);
    },
    release: async () => {
      const handle = mine;
      mine = null;
      await handle?.release();
    },
    watch: (listener) => {
      listeners.add(listener);
      stopPolling ??= every(tick, options.pollMs ?? POLL_MS);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          stopPolling?.();
          stopPolling = null;
        }
      };
    },
    dispose: () => {
      listeners.clear();
      stopPolling?.();
      stopPolling = null;
      const handle = mine;
      mine = null;
      void handle?.release().catch(() => undefined);
    },
  };
};
