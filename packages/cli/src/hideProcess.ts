import { hideNodeProcess } from "../../web/src/entities/query/lib/importedConnector/browserPath";

// Imported first by the embed worker, before the model library (ES modules evaluate in import order). Node's
// `process` sends transformers.js down its Node path (onnxruntime-node, which the bundle does not carry and
// whose vectors are only 0.99 cosine to the plugin's); hiding it keeps the browser path the plugin runs.
// Silent on stdout: a worker's console is the command's, and stdout is the JSON.
hideNodeProcess(
  globalThis,
  () => undefined,
  (message, error) => console.error(message, error),
);
