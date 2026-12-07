import { Worker } from "node:worker_threads";

import type { EmbedProgress } from "../../web/src/entities/query/lib/importedConnector/embedProgress";
import type { EmbedModel } from "../../web/src/entities/query/lib/importedConnector/embedTasks";

import { modelIsCached } from "./modelCache";

/** What an embedder is to the rest of the CLI: texts in, vectors out. The pool is one; a test's fake is another. */
export interface Embedder {
  /** Starts the workers and loads the model, rejecting with its own words when the model will not load. */
  ready(): Promise<void>;
  /** The vectors of the texts, mean-pooled over tokens and normalised, in order. */
  embed(texts: readonly string[]): Promise<Float32Array[]>;
  close(): Promise<void>;
}

/**
 * The pool itself failed: a worker died, would not start, or the embedder was closed. It is not the fault of
 * the text being embedded, so a caller does not blame that text, and it is sticky: every later call fails with it too.
 */
export class EmbedPoolError extends Error {
  override name = "EmbedPoolError";
}

/**
 * Closes the embedder when the signal aborts, so a model that is still loading stops loading: the stop is
 * heard even if it came before this call (`addEventListener` on an aborted signal never fires). Returns the
 * function that takes the listener off again.
 */
export const closeOnAbort = (embedder: Embedder, signal: AbortSignal | undefined): (() => void) => {
  if (!signal) return () => undefined;
  const stop = () => void embedder.close().catch(() => undefined);
  if (signal.aborted) stop();
  else signal.addEventListener("abort", stop, { once: true });
  return () => signal.removeEventListener("abort", stop);
};

/** What a worker is told when it starts (`workerData`). */
export interface WorkerInit {
  cacheRoot: string;
  model: EmbedModel;
}

/** A passage for a worker to embed. */
export interface ToWorker {
  id: number;
  text: string;
}

/** What a worker says back: it is ready; a vector or an error for a passage; a progress report; or it could not start. */
type FromWorker =
  | { ready: true }
  | { fatal: string }
  | { progress: EmbedProgress }
  | { id: number; vector: Float32Array }
  | { id: number; error: string };

export interface PoolOptions {
  /** How many worker threads: 4 for an index pass, 1 when only a query needs embedding. */
  size: number;
  cacheRoot: string;
  model: Required<EmbedModel>;
  /** The worker's file. The bundle puts `embed.worker.mjs` beside the command. */
  workerUrl: URL;
  /** How the model's load and download are going, for stderr. Never carries note text. */
  onProgress?: (progress: EmbedProgress) => void;
}

interface Task {
  text: string;
  resolve: (vector: Float32Array) => void;
  reject: (error: Error) => void;
}

interface Slot {
  worker: Worker;
  ready: Promise<void>;
  /** The passage it is working on, by id. */
  busy: Map<number, Task>;
}

/**
 * `size` worker threads, each the plugin's single-thread WASM path (`embed.worker.ts`). The workers start
 * when the first text is asked for, so a run that embeds nothing starts none. The first one starts alone
 * when the model is not in the cache, so a first run downloads it once and not once per worker. About
 * 780 MB of memory each, which is why a search with nothing to embed asks for one.
 */
export const createEmbedPool = (options: PoolOptions): Embedder => {
  const queue: Task[] = [];
  const slots: Slot[] = [];
  let starting: Promise<void> | null = null;
  let failure: Error | null = null;
  let closed = false;
  let nextId = 0;

  /** The pool's own failure, whatever raised it: a caller tells it from a text the model choked on by its class. */
  const poolError = (error: Error): EmbedPoolError => (error instanceof EmbedPoolError ? error : new EmbedPoolError(error.message, { cause: error }));

  const fail = (raised: Error): void => {
    failure ??= poolError(raised);
    for (const task of queue.splice(0)) task.reject(failure);
    for (const slot of slots) for (const task of slot.busy.values()) task.reject(failure);
    for (const slot of slots) slot.busy.clear();
  };

  const pump = (slot: Slot): void => {
    if (failure || slot.busy.size > 0) return;
    const task = queue.shift();
    if (!task) return;
    const id = (nextId += 1);
    slot.busy.set(id, task);
    const message: ToWorker = { id, text: task.text };
    slot.worker.postMessage(message);
  };

  const closedError = (): EmbedPoolError => new EmbedPoolError("The embedder was closed.");

  const spawn = (): Slot => {
    const init: WorkerInit = { cacheRoot: options.cacheRoot, model: options.model };
    const worker = new Worker(options.workerUrl, { workerData: init, stdout: false, stderr: false });
    const slot: Slot = { worker, busy: new Map(), ready: Promise.resolve() };
    slot.ready = new Promise<void>((resolve, reject) => {
      worker.on("message", (message: FromWorker) => {
        if ("ready" in message) {
          resolve();
          pump(slot);
        } else if ("fatal" in message) {
          const error = poolError(new Error(message.fatal));
          reject(error);
          fail(error);
        } else if ("progress" in message) {
          options.onProgress?.(message.progress);
        } else {
          const task = slot.busy.get(message.id);
          slot.busy.delete(message.id);
          if (task) {
            if ("error" in message) task.reject(new Error(message.error));
            else task.resolve(message.vector);
          }
          pump(slot);
        }
      });
      worker.on("error", (raised) => {
        const error = poolError(raised);
        reject(error);
        fail(error);
      });
      worker.on("exit", (code) => {
        // A worker that ends before it said it was ready settles `ready` however it ended, or whoever waits on
        // it waits for ever: a closed pool's terminated workers end here too. A later reject changes nothing.
        if (closed) {
          reject(closedError());
          return;
        }
        const error = new EmbedPoolError(`An embedding worker stopped (exit ${code}).`);
        reject(error);
        fail(error);
      });
    });
    // A failure is reported through the tasks; an unhandled rejection here would end the process first.
    slot.ready.catch(() => undefined);
    slots.push(slot);
    return slot;
  };

  const start = (): Promise<void> => {
    starting ??= (async () => {
      const cached = await modelIsCached(options.cacheRoot, options.model.model, options.model.revision);
      // A close during an await ends the start: a worker made after it would never be terminated.
      if (closed) throw closedError();
      if (cached || options.size === 1) {
        for (let index = 0; index < options.size; index += 1) spawn();
      } else {
        // Not downloaded yet: the first worker fetches it, the rest then read it from the cache.
        const first = spawn();
        await first.ready;
        if (closed) throw closedError();
        for (let index = 1; index < options.size; index += 1) spawn();
      }
      await Promise.all(slots.map((slot) => slot.ready));
    })();
    return starting;
  };

  /** Starts the workers (once) and feeds them. A model that will not load fails every call with its own words. */
  const begin = (): Promise<void> => {
    if (closed) return Promise.reject(closedError());
    const started = start();
    started.then(
      () => slots.forEach(pump),
      (error: unknown) => fail(error instanceof Error ? error : new Error(String(error))),
    );
    return started;
  };

  return {
    ready: begin,
    embed: async (texts) => {
      if (closed) throw closedError();
      if (failure) throw failure;
      const vectors = texts.map((text) => new Promise<Float32Array>((resolve, reject) => queue.push({ text, resolve, reject })));
      begin().catch(() => undefined);
      return Promise.all(vectors);
    },
    close: async () => {
      closed = true;
      fail(closedError());
      await Promise.all(slots.map((slot) => slot.worker.terminate()));
    },
  };
};
