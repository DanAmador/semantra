// packages/obsidian-plugin/src/host/nodeIndexEnv.ts
import { promises as nodeFs } from "fs";
import { hostname } from "os";

import type { IndexEnv } from "@semantra/core";

/**
 * Node's `fs` and `os` and the process, handed to the vector index (tickets 026, 031). The one place the plugin
 * requires a Node module: both manifests are `isDesktopOnly`, Obsidian's page has Node, and `esbuild.config.mjs`
 * marks `fs` and `os` external (it builds with `platform: "browser"`, where they would not resolve), so `main.js`
 * keeps `require("fs")` and `require("os")` as runtime requires. `scripts/checkDist.mjs` checks they stayed that way.
 */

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

/** Reads a vault file's text straight from the disk, by its vault path (ticket 308). */
export const nodeReadText =
  (root: string) =>
  (path: string): Promise<string> =>
    nodeFs.readFile(`${root}/${path}`, "utf8");

export const nodeIndexEnv = (): IndexEnv => ({
  fs: nodeFs,
  now: () => Date.now(),
  sleep: (ms) => new Promise((done) => window.setTimeout(done, ms)),
  pid: typeof process === "undefined" ? 0 : process.pid,
  host: hostname(),
  isAlive: alive,
});
