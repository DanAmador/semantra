import "./hideProcess";
import { readFile } from "node:fs/promises";
import { parentPort, workerData } from "node:worker_threads";

import * as transformers from "@huggingface/transformers";

import type { EmbedProgress } from "../../web/src/entities/query/lib/importedConnector/embedProgress";
import { configureRuntime } from "../../web/src/entities/query/lib/importedConnector/embedRuntime";
import { embedTasksWith } from "../../web/src/entities/query/lib/importedConnector/embedTasks";

import type { ToWorker, WorkerInit } from "./embedPool";
import { useFileCache } from "./modelCache";

/**
 * One embed worker thread: the plugin's own path in Node (ticket 024). transformers.js's browser build on
 * onnxruntime-web's asyncify WASM with one thread, set up by the same `configureRuntime` and `embedTasksWith`
 * the plugin's embed Worker runs, so the vectors are bit-identical to the plugin's. The WASM sits beside this
 * file. The model loads once, then each message is one passage and each reply its vector.
 */
const port = parentPort!;
const init = workerData as WorkerInit;
const say = (progress: EmbedProgress) => port.postMessage({ progress });
const tasks = embedTasksWith(async () => transformers, say);

const start = async (): Promise<void> => {
  configureRuntime(transformers, await readFile(new URL("./ort-wasm-simd-threaded.asyncify.wasm", import.meta.url)));
  useFileCache(transformers.env as unknown as Parameters<typeof useFileCache>[0], init.cacheRoot);
  await tasks.load(init.model);
  port.postMessage({ ready: true });
};

port.on("message", (message: ToWorker) => {
  tasks.embed({ ...init.model, text: message.text }).then(
    (vector) => {
      // A copy: the tensor's own buffer is not ours to hand over.
      const copy = new Float32Array(vector);
      port.postMessage({ id: message.id, vector: copy }, [copy.buffer]);
    },
    (error: unknown) => port.postMessage({ id: message.id, error: error instanceof Error ? error.message : String(error) }),
  );
});

start().catch((error: unknown) => port.postMessage({ fatal: error instanceof Error ? error.message : String(error) }));
