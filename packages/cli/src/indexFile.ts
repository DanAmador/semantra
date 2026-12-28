import { promises as nodeFs } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers";

import { indexPaths as pathsUnder, recipeId, type IndexEnv, type IndexPaths } from "@semantra/core";

/**
 * The CLI's half of the shared vector index (ticket 026): `<vault>/.semantra/vectors-<id>.json` and its
 * advisory marker `indexing-<id>.json`. The rules (the torn and corrupt file, temp, rename and read-back,
 * the `wx` marker with its takeover, the beat and the release) are core's `indexStore.ts`, which the
 * plugin's `vectorIndexFile.ts` calls too (ticket 031); what is left here is `node:fs`, the process and
 * the machine's name, handed to it.
 */
export {
  claimMarker,
  currentMarker,
  readIndex,
  saveIndex,
  type Claim,
  type IndexEnv,
  type IndexFs,
  type IndexPaths,
  type MarkerHandle,
  type ReadOutcome,
  type SaveResult,
} from "@semantra/core";

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: it runs, under another user.
    return (error as { code?: string } | null)?.code !== "ESRCH";
  }
};

export const realEnv = (): IndexEnv => ({
  fs: nodeFs,
  now: () => Date.now(),
  sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
  pid: process.pid,
  host: hostname(),
  isAlive: alive,
});

/** The index folder's paths under a vault root, joined as this platform does. */
export const indexPaths = (root: string, id: string = recipeId()): IndexPaths => pathsUnder(root, join, id);
