import { promises as fsp } from "node:fs";
import { join } from "node:path";

import type { IndexAdapter } from "../src/host/vaultIndexEnv";

export const there = (path: string) => fsp.stat(path).then(() => true, () => false);

/** Obsidian's desktop adapter over a real folder: paths from the vault's root, and no rename over a file. */
export const folderAdapter = (root: string): IndexAdapter => {
  const at = (path: string) => join(root, path);
  return {
    exists: (path) => there(at(path)),
    stat: async (path) => {
      const stat = await fsp.stat(at(path)).catch(() => null);
      return stat && { type: stat.isFile() ? "file" : "folder", size: stat.size, ctime: stat.ctimeMs, mtime: stat.mtimeMs };
    },
    list: async (path) => ({ files: (await fsp.readdir(at(path))).map((name) => `${path}/${name}`), folders: [] }),
    read: (path) => fsp.readFile(at(path), "utf8"),
    write: (path, data) => fsp.writeFile(at(path), data),
    mkdir: async (path) => void (await fsp.mkdir(at(path), { recursive: true })),
    remove: (path) => fsp.unlink(at(path)),
    rename: async (from, to) => {
      if (await there(at(to))) throw new Error("Destination file already exists!");
      await fsp.rename(at(from), at(to));
    },
  };
};
