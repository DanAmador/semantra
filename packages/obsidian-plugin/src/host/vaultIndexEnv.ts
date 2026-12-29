// packages/obsidian-plugin/src/host/vaultIndexEnv.ts
import { hostname } from "os";

import type { IndexEnv, IndexFs } from "@semantra/core";
import type { DataAdapter } from "obsidian";

/**
 * What the vector index (tickets 026, 031) needs from the computer, from Obsidian's own vault adapter: every path is
 * relative to the vault, so nothing outside it can be reached. The plugin loads no Node file module.
 * `os` gives this computer's name, which the marker carries so the command line can tell whose it is.
 */

/** The part of Obsidian's adapter the index uses. */
export type IndexAdapter = Pick<DataAdapter, "exists" | "stat" | "list" | "read" | "write" | "mkdir" | "remove" | "rename">;

/** An error with the code core's rules read, as Node's own would carry. */
const coded = (code: string, path: string): Error => Object.assign(new Error(`${code}: ${path}`), { code });

/** Vault paths, joined: the index folder sits at the vault's root, so its parent is the empty path. */
export const joinVaultPath = (...parts: string[]): string => parts.filter((part) => part !== "").join("/");

export const adapterIndexFs = (adapter: IndexAdapter): IndexFs => {
  /** A missing file has one meaning to core (`ENOENT`), however the adapter says it. */
  const orMissing = async <T>(path: string, work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (!(await adapter.exists(path))) throw coded("ENOENT", path);
      throw error;
    }
  };
  return {
    readFile: (path) => orMissing(path, () => adapter.read(path)),
    writeFile: async (path, data, options) => {
      if (options?.flag !== "wx") return adapter.write(path, data);
      if (await adapter.exists(path)) throw coded("EEXIST", path);
      await adapter.write(path, data);
      // The adapter cannot make a file only if there is none. Of two writers at the same moment the last one
      // wrote what is there now, so the other finds a text that is not its own and gives way.
      if ((await adapter.read(path)) !== data) throw coded("EEXIST", path);
    },
    rename: async (from, to) => {
      if (!(await adapter.exists(to))) return orMissing(from, () => adapter.rename(from, to));
      // Obsidian does not rename over a file. The full text stays in `from` until `to` holds it; a reader that
      // meets a half-written file reads it again (`readIndex`).
      await adapter.write(to, await orMissing(from, () => adapter.read(from)));
      await adapter.remove(from);
    },
    unlink: (path) => orMissing(path, () => adapter.remove(path)),
    mkdir: async (path) => {
      if (!(await adapter.exists(path))) await adapter.mkdir(path);
    },
    stat: async (path) => {
      const stat = await adapter.stat(path);
      if (!stat) throw coded("ENOENT", path);
      return { size: stat.size, mtimeMs: stat.mtime };
    },
    readdir: async (path) => (await adapter.list(path)).files.map((file) => file.slice(file.lastIndexOf("/") + 1)),
  };
};

/** Whether a process of this machine still runs. A marker whose owner is gone is stale at once. Unknown counts as running. */
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: it runs, under another user. Anything but "no such process" is not proof it is gone.
    return (error as { code?: string } | null)?.code !== "ESRCH";
  }
};

export const vaultIndexEnv = (adapter: IndexAdapter): IndexEnv => ({
  fs: adapterIndexFs(adapter),
  now: () => Date.now(),
  sleep: (ms) => new Promise((done) => window.setTimeout(done, ms)),
  pid: typeof process === "undefined" ? 0 : process.pid,
  host: hostname(),
  isAlive: alive,
});
