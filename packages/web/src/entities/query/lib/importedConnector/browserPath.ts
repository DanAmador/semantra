/**
 * Keeps transformers.js on its browser path inside a Worker that is hosted by Electron (Obsidian).
 * transformers.js takes Node's path when `process.release.name === "node"`: onnxruntime-node (an empty
 * stand-in in our build, so no WASM backend), `cpu`/`coreml` device lists, file-system caching, return
 * paths. Electron exposes Node's `process` in a Worker, plain Chromium does not, so the same bundle
 * took the browser path in a smoke test and the Node path in Obsidian. Nothing in the embed Worker
 * needs `process`: it is hidden from the Worker's scope before the library is read
 * (`hostEmbedPrelude.ts`).
 *
 * Not done on purpose: naming onnxruntime-web outright at `globalThis[Symbol.for("onnxruntime")]`.
 * transformers.js then skips its whole browser branch, which is what fills its list of devices, so
 * every load fails with `Unsupported device: "wasm". Should be one of: .`
 */

/**
 * Hides `scope.process` when it has one, so the library sees a browser. True when a process was hidden.
 * A `process` that cannot be hidden is said (`warn`), not thrown: the Worker still starts.
 */
export const hideNodeProcess = (
  scope: object,
  say: (message: string) => void = (message) => console.debug(message),
  warn: (message: string, error?: unknown) => void = (message, error) => console.warn(message, error),
): boolean => {
  if (typeof (scope as { process?: unknown }).process === "undefined") return false;
  try {
    Object.defineProperty(scope, "process", { value: undefined, configurable: true, writable: true, enumerable: false });
  } catch (error) {
    warn("Semantra: Similar could not hide Node's process from its Worker; it may take the wrong path.", error);
    return false;
  }
  say("Semantra: Similar runs on the browser path in this Worker.");
  return true;
};
