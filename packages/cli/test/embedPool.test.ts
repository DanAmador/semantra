import { promises as fsp } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createEmbedPool, EmbedPoolError, type Embedder } from "../src/embedPool";
import { indexPaths } from "../src/indexFile";
import { refreshIndex } from "../src/refresh";

import { cleanUp, exists, fixtureVault, tempDir, testEnv } from "./helpers";

afterEach(cleanUp);

const MODEL = { model: "stand-in", dtype: "q8", revision: "none" } as const;

/** The real pool over a stub worker file; `cacheRoot` is where the stub writes its heartbeats. */
const poolOver = (worker: string, cacheRoot: string, size = 1): Embedder =>
  createEmbedPool({ size, cacheRoot, model: MODEL, workerUrl: new URL(`./workers/${worker}`, import.meta.url) });

/** What `promise` came to within `ms`: its value or its error's message, or "still pending". */
const outcome = (promise: Promise<unknown>, ms: number): Promise<string> => {
  // Cleared once settled: the index pass test counts the timers left alive, and this one must not be among them.
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise.then(
      () => "resolved",
      (error: unknown) => `rejected: ${error instanceof Error ? error.message : String(error)}`,
    ),
    new Promise<string>((done) => (timer = setTimeout(() => done("still pending"), ms))),
  ]).finally(() => clearTimeout(timer));
};

const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const heartbeats = async (dir: string): Promise<string[]> => (await fsp.readdir(dir)).filter((name) => name.startsWith("beat-")).sort();
const beatTimes = async (dir: string): Promise<string[]> => Promise.all((await heartbeats(dir)).map((name) => fsp.readFile(join(dir, name), "utf8")));
/** Waits for the one stub worker to be up: its thread takes as long to start as the machine lets it. */
const running = (dir: string): Promise<void> => vi.waitFor(async () => expect(await heartbeats(dir)).toHaveLength(1), { timeout: 10_000, interval: 5 });

describe("closing the real pool while the model loads", () => {
  it("rejects ready() and ends the worker, instead of waiting for a model that will never say it is ready", async () => {
    const dir = await tempDir();
    const pool = poolOver("never-ready.mjs", dir);
    const ready = pool.ready();
    await running(dir);
    await pool.close();
    expect(await outcome(ready, 10_000)).toBe("rejected: The embedder was closed.");
    // The worker is gone: its heartbeat does not move any more.
    const stopped = await beatTimes(dir);
    await pause(150);
    expect(await beatTimes(dir)).toEqual(stopped);
  });

  it("starts no worker when it is closed before it has looked at the cache", async () => {
    const dir = await tempDir();
    const pool = poolOver("never-ready.mjs", dir, 4);
    const ready = pool.ready();
    await pool.close();
    expect(await outcome(ready, 10_000)).toBe("rejected: The embedder was closed.");
    await pause(150);
    expect(await heartbeats(dir)).toEqual([]);
  });

  it("starts no more workers when it is closed while the first one downloads the model", async () => {
    const dir = await tempDir();
    const pool = poolOver("never-ready.mjs", dir, 4);
    const ready = pool.ready();
    await running(dir);
    await pool.close();
    expect(await outcome(ready, 10_000)).toBe("rejected: The embedder was closed.");
    await pause(150);
    expect(await heartbeats(dir)).toHaveLength(1);
  });

  it("ends an index pass that a stop catches in the model load: it settles, releases its marker and leaves nothing running", async () => {
    const root = await fixtureVault();
    const paths = indexPaths(root);
    const dir = await tempDir();
    const controller = new AbortController();
    const pool = poolOver("never-ready.mjs", dir);
    const timersBefore = process.getActiveResourcesInfo().filter((name) => name === "Timeout").length;
    const said: string[] = [];
    const pass = refreshIndex({
      root,
      name: "Vault",
      paths,
      env: testEnv({ now: () => Date.now(), sleep: async () => undefined }),
      writer: "cli test",
      embedderFor: () => pool,
      wait: false,
      say: (message) => said.push(message),
      signal: controller.signal,
      beatEveryMs: 20,
      saveEveryMs: 20,
      sayEveryMs: 20,
    });
    // The pass is in the model load, beating.
    await running(dir);
    expect(await exists(paths.marker)).toBe(true);
    controller.abort();
    const result = await outcome(pass.then((done) => `aborted ${done.aborted}, pending ${done.pending}`), 10_000);
    expect(result).toBe("resolved");
    expect(await pass).toMatchObject({ aborted: true, pending: 6, embedded: 0 });
    expect(await exists(paths.marker)).toBe(false);
    // No interval is left to keep the process alive, and the marker does not come back.
    expect(process.getActiveResourcesInfo().filter((name) => name === "Timeout").length).toBeLessThanOrEqual(timersBefore);
    const stopped = await beatTimes(dir);
    await pause(150);
    expect(await beatTimes(dir)).toEqual(stopped);
    expect(await exists(paths.marker)).toBe(false);
    await pool.close();
  });
});

describe("a worker that dies", () => {
  it("fails the passage and every later call with the pool's own error", async () => {
    const pool = poolOver("dies-when-asked.mjs", await tempDir());
    await pool.ready();
    const first = await outcome(pool.embed(["a passage"]), 10_000);
    expect(first).toBe("rejected: An embedding worker stopped (exit 3).");
    const error = await pool.embed(["another"]).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(EmbedPoolError);
    await pool.close();
  });
});
