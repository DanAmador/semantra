/**
 * How onnxruntime-web is set up to evaluate the model, for every place that embeds with the plugin's
 * runtime: the host's embed Worker (`hostEmbed.worker.ts`) and the CLI's worker threads. One function, so
 * the two can only drift together; the vector index's recipe names this runtime (core `EMBED_RECIPE`),
 * and a guard test holds the two to each other. Nothing here may touch a store, the DOM or React.
 */

/**
 * One thread: a blob: script cannot start onnxruntime's thread workers, Obsidian's page is not
 * cross-origin isolated so it would run one anyway, and vectors made on more threads are not
 * guaranteed to equal these. The recipe's `runtime` ends in `/1-thread`.
 */
export const EMBED_THREADS = 1;

/** The part of the model library the runtime needs: its `env`, whose onnx backend is onnxruntime-web. */
interface RuntimeLibrary {
  env: { allowLocalModels: boolean; backends: { onnx: { wasm?: { wasmBinary?: unknown; wasmPaths?: unknown; numThreads?: number } } } };
}

/**
 * Hands onnxruntime the WASM as bytes, so it fetches nothing, and keeps the library off its local-model
 * path. Call it once, before the first model loads.
 */
export const configureRuntime = (library: RuntimeLibrary, wasmBytes: ArrayBuffer | Uint8Array): void => {
  const wasm = library.env.backends.onnx.wasm;
  if (!wasm) throw new Error("Similar could not start: this onnxruntime has no WASM backend.");
  wasm.wasmBinary = wasmBytes;
  // No CDN: transformers.js names jsDelivr's copies when it loads; with no `mjs` named, onnxruntime
  // uses the factory bundled in the file, and with `wasmBinary` it fetches no .wasm.
  wasm.wasmPaths = {};
  wasm.numThreads = EMBED_THREADS;
  library.env.allowLocalModels = false;
};
