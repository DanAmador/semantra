/**
 * What the host's embedding worker and the page agree on (ticket 022): the two files a host keeps
 * beside the app for Similar, and the words a failed model load is reported in. No imports: the
 * worker, the page and the build config all read this file.
 */

/** The files Similar needs from the host, by the names the plugin build writes them under. */
export const HOST_EMBED_FILES = {
  /** The embedding worker: transformers.js and onnxruntime as one ES module. */
  script: "semantra-embed-worker.js",
  /** onnxruntime's WASM, the build its bundled factory pairs with. */
  wasm: "ort-wasm-simd-threaded.asyncify.wasm",
} as const;

/**
 * The person chose not to have Similar (the public edition asks before it downloads anything). A host
 * rejects `readAsset` with this; the runner passes it on unchanged and the notice stays quiet, because
 * no one is told about an answer they gave.
 */
export class SimilarDeclinedError extends Error {
  constructor() {
    super("Similar is off. Turn it on in Semantra's settings to find notes by meaning.");
    this.name = "SimilarDeclinedError";
  }
}

/** By name, so an error that crossed a Worker or a bundle boundary still counts. */
export const isSimilarDeclined = (error: unknown): boolean => error instanceof Error && error.name === "SimilarDeclinedError";

/**
 * A host's own reason it cannot give Similar a file, in words for people (a download that failed, a file
 * that did not match what this version expects). The runner keeps its message as it is, where any other
 * failure to read becomes "missing from the plugin folder".
 */
export class AssetUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AssetUnavailableError";
  }
}

export const isAssetUnavailable = (error: unknown): boolean => error instanceof Error && error.name === "AssetUnavailableError";

/**
 * A failed load or embedding, in words: a model that could not be downloaded (offline, or the request
 * failed) is said so; any other error is kept as the library wrote it.
 */
export const wordedEmbedError = (error: unknown, online: boolean): Error => {
  const message = error instanceof Error ? error.message : String(error);
  if (!online || /failed to fetch|network|load failed|could not locate file|ERR_INTERNET|ERR_NAME/i.test(message)) {
    return new Error("Similar could not download its model from Hugging Face. Check the connection and try again.");
  }
  return error instanceof Error ? error : new Error(message);
};
