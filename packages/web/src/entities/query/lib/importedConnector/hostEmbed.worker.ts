/// <reference lib="webworker" />
// First: a host built on Electron shows a Worker Node's `process`, which sends the library down its Node
// path. The prelude hides it before the library is read (ES modules evaluate in import order: `browserPath.ts`).
import "./hostEmbedPrelude";
import { env, pipeline } from "@huggingface/transformers";

import { configureRuntime } from "./embedRuntime";
import { embedTasksWith, type EmbedModel } from "./embedTasks";
import { wordedEmbedError } from "./hostEmbed";

import { postProgress, serveTasks } from "@/shared/lib/offThread";

/**
 * The embed Worker a host keeps beside the app (ticket 022): built on its own into
 * `semantra-embed-worker.js` (`vite.plugin.worker.config.mts`), read by the page through the host and
 * started from a Blob URL (`hostEmbedRunner.ts`). Nothing reaches out for code: onnxruntime's WASM
 * arrives as bytes in the first task, `runtime`, before any model loads. Only the model's weights are
 * downloaded, from Hugging Face, the first time.
 */
let haveRuntime!: () => void;
const runtimeReady = new Promise<void>((resolve) => {
  haveRuntime = resolve;
});

/** The two parts of the library Similar uses: named, so the build leaves the rest out (`scripts/textEmbeddingOnly.ts`). */
const library = { env, pipeline };

// The model load says how it goes (and how much it downloads) to the page, which shows it.
const tasks = embedTasksWith(
  async () => {
    await runtimeReady;
    return library;
  },
  (progress) => postProgress(progress),
);

/** A load that fails is said in words: offline, or a model the library could not read. */
const worded = async <T>(work: Promise<T>): Promise<T> => {
  try {
    return await work;
  } catch (error) {
    throw wordedEmbedError(error, navigator.onLine);
  }
};

serveTasks({
  runtime: (input: { wasm: ArrayBuffer }): true => {
    configureRuntime(library, input.wasm);
    haveRuntime();
    return true;
  },
  load: (input: EmbedModel) => worded(tasks.load(input)),
  embed: (input: EmbedModel & { text: string }) => worded(tasks.embed(input)),
});
