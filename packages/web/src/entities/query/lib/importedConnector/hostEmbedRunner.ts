import { embedNotice, noticed, type EmbedNotice } from "./embedNotice";
import type { EmbedProgress } from "./embedProgress";
import type { embedTasksWith } from "./embedTasks";
import { HOST_EMBED_FILES, isAssetUnavailable, isSimilarDeclined } from "./hostEmbed";

import type { HostPort } from "@/shared/host/hostPort";
import { createTaskRunner, WorkerStoppedError, type TaskError, type TaskRunner } from "@/shared/lib/offThread";

type EmbedTasks = ReturnType<typeof embedTasksWith>;

/** The embed Worker's tasks (`hostEmbed.worker.ts` serves them): the tab's two, after `runtime`. */
type HostEmbedTasks = EmbedTasks & { runtime: (input: { wasm: ArrayBuffer }) => true };

/** What `meaning.ts` and `vaultEmbedding.ts` call, on either path. */
export type EmbedRunner = Pick<TaskRunner<EmbedTasks>, "run">;

/** The page never embeds itself on this path: main.js does not carry the model's library. */
const NOT_HERE = "Similar could not start its embedding worker.";
// After a crash the runner falls back to these: still no Worker, which is no note's fault (F11).
const workerGone = () => Promise.reject(new WorkerStoppedError(NOT_HERE));
const inThread: HostEmbedTasks = { runtime: () => true, load: workerGone, embed: workerGone };

const revive = (error: TaskError): Error => {
  const revived = new Error(error.message);
  revived.name = error.name;
  return revived;
};

const size = (bytes: number): string => (bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${bytes} bytes`);

const read = async (
  readAsset: NonNullable<HostPort["readAsset"]>,
  name: string,
  onProgress?: (loaded: number, total: number) => void,
): Promise<ArrayBuffer> => {
  try {
    return await readAsset(name, onProgress);
  } catch (error) {
    // A no from the person, or a host's own worded reason (a failed download): said as it is.
    if (isSimilarDeclined(error) || isAssetUnavailable(error)) throw error;
    console.warn(`Semantra: Similar could not read ${name}.`, error);
    throw new Error(`Similar could not start: ${name} is missing from the plugin folder. Reinstall the plugin.`);
  }
};

export type MakeWorker = (url: string) => Worker;

const moduleWorker: MakeWorker = (url) => new Worker(url, { type: "module", name: "semantra-embed" });

/**
 * Similar on a host that keeps the embed Worker beside the app (ticket 022). Nothing happens until
 * the first task: then the worker script and onnxruntime's WASM are read through the host, the script
 * starts as a module Worker from a Blob URL (same origin as the page, which a host's own file URL is
 * not), and the WASM goes to it as bytes. A start that fails is not remembered: the next task tries
 * again, so a file put back works without a reload. `stop` ends the Worker (the model it holds is
 * about 200 MB of memory) and fails what it was still working on; the next task starts a new one.
 */
export const createHostEmbedRunner = (
  readAsset: NonNullable<HostPort["readAsset"]>,
  makeWorker: MakeWorker = moduleWorker,
  notice: EmbedNotice = embedNotice,
): HostEmbedRunner => {
  let started: Promise<TaskRunner<EmbedTasks>> | null = null;
  /** The running Worker's end: terminating it, and failing what waits on it. */
  let end: (() => void) | null = null;
  let ended: Promise<never> = new Promise(() => {});
  /** Bumped by each `stop`: a start that began before it makes no Worker, or ends the one it made. */
  let generation = 0;
  const STOPPED = "Similar stopped: the Semantra view closed.";

  const start = async (): Promise<TaskRunner<EmbedTasks>> => {
    const mine = generation;
    console.info("Semantra: Similar is reading its worker files.");
    // A host that fetches the files (the public edition) says how far it is; both reads hear the same count.
    const onProgress = (loaded: number, total: number) => notice.fetching(loaded, total);
    const [script, wasm] = await Promise.all([
      read(readAsset, HOST_EMBED_FILES.script, onProgress),
      read(readAsset, HOST_EMBED_FILES.wasm, onProgress),
    ]);
    // The view closed while the files were read (about 27 MB): no Worker for it.
    if (mine !== generation) throw new Error(STOPPED);
    console.info(`Semantra: Similar read ${HOST_EMBED_FILES.script} (${size(script.byteLength)}) and ${HOST_EMBED_FILES.wasm} (${size(wasm.byteLength)}).`);
    const url = URL.createObjectURL(new Blob([script], { type: "text/javascript" }));
    try {
      let worker: Worker;
      try {
        worker = makeWorker(url);
      } catch (error) {
        console.warn("Semantra: Similar's embedding worker would not start.", error);
        throw new Error(NOT_HERE);
      }
      console.info("Semantra: Similar worker started.");
      // What a Worker that fails to load its script says is only in this event, which the task runner drops.
      worker.addEventListener?.("error", (event) => {
        const { message, filename, lineno } = event as ErrorEvent;
        console.warn("Semantra: Similar's worker reported an error.", message, filename, lineno);
      });
      worker.addEventListener?.("messageerror", () => console.warn("Semantra: Similar's worker sent a message the page could not read."));
      const runner = createTaskRunner(inThread, () => worker, revive, (progress) => notice.progress(progress as EmbedProgress));
      ended = new Promise<never>((_resolve, reject) => {
        end = () => {
          worker.terminate();
          reject(new Error(STOPPED));
        };
      });
      ended.catch(() => {});
      try {
        await Promise.race([runner.run("runtime", { wasm }), ended]);
      } catch (error) {
        if (mine !== generation) throw new Error(STOPPED);
        // A Worker that would not take its runtime is ended here, not left for the next start.
        worker.terminate();
        end = null;
        console.warn("Semantra: Similar's embedding worker stopped while starting.", error);
        throw new Error(NOT_HERE);
      }
      console.info("Semantra: Similar runtime accepted by the worker.");
      // Stopped as `runtime` answered: `stop` already ended this Worker.
      if (mine !== generation) throw new Error(STOPPED);
      // The same Worker, seen through the two tasks callers send it once `runtime` has run.
      return runner as unknown as TaskRunner<EmbedTasks>;
    } finally {
      // The Worker has its script once it answered (or will never have it): the URL is not needed.
      URL.revokeObjectURL(url);
    }
  };

  const ready = (): Promise<TaskRunner<EmbedTasks>> => {
    if (!started) {
      const starting = start();
      started = starting;
      starting.catch(() => {
        if (started === starting) started = null;
      });
    }
    return started;
  };

  const run: HostEmbedRunner["run"] = (task, input) => {
    const starting = ready();
    return starting.then((runner) => {
      const answer = Promise.race([runner.run(task, input), ended]);
      answer.catch(() => {
        // A Worker that crashed answers nothing more: the next task starts a new one. Only this
        // Worker's start is forgotten: a stop and a newer start since then are left alone.
        if (started === starting && !runner.offloads()) started = null;
      });
      return answer;
    });
  };

  return {
    // The notice follows the first task of a start: its reading, its Worker and its model load.
    run: noticed(run as (...args: unknown[]) => Promise<unknown>, notice) as HostEmbedRunner["run"],
    stop: () => {
      generation += 1;
      started = null;
      end?.();
      end = null;
      notice.reset();
    },
  };
};

export type HostEmbedRunner = EmbedRunner & { stop(): void };

const runners = new WeakMap<NonNullable<HostPort["readAsset"]>, HostEmbedRunner>();

/** Ends the host's embed Worker, if one runs: the app's side of the host stops (`startHostGlue.ts`). */
export const stopHostEmbedRunner = (host: HostPort): void => {
  if (host.readAsset) runners.get(host.readAsset)?.stop();
};

/** The host's embed runner, one per host: a host without the files cannot offer Similar. */
export const hostEmbedRunner = (host: HostPort): EmbedRunner => {
  const { readAsset } = host;
  if (!readAsset) throw new Error("Similar is not available here: this host does not keep its embedding files.");
  let runner: HostEmbedRunner | undefined = runners.get(readAsset);
  if (!runner) {
    runner = createHostEmbedRunner(readAsset);
    runners.set(readAsset, runner);
  }
  return runner;
};
