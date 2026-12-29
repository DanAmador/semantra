// packages/cli/esbuild.config.mjs
// The CLI as two ES modules and the WASM beside them (ticket 024, 026):
//   dist/semantra.mjs         the command, with core inside. It loads no model library.
//   dist/embed.worker.mjs     one worker thread: transformers.js's BROWSER build on onnxruntime-web's WASM,
//                             the path the Obsidian plugin runs, so the vectors are the plugin's.
//   dist/ort-wasm-simd-threaded.asyncify.wasm   the file the recipe names (its SHA-256 is in similarFiles.json).
// Both bundles resolve with the `browser` condition (as the plugin's worker build does), so transformers.js
// takes its web build and never onnxruntime-node (about 290 MB) or sharp. Node's own modules stay `node:`
// imports. transformers and onnxruntime-web are devDependencies for that reason: the bundle carries them.
import { chmodSync, copyFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const out = here("./dist/");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const common = {
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "node20",
  conditions: ["import", "module", "browser", "default"],
  external: ["node:*"],
  tsconfig: here("./tsconfig.json"),
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  logLevel: "info",
  legalComments: "none",
};

await build({
  ...common,
  entryPoints: { semantra: here("./src/bin.ts") },
  outdir: out,
  outExtension: { ".js": ".mjs" },
  banner: { js: "#!/usr/bin/env node" },
  minify: false,
});
await build({
  ...common,
  entryPoints: { "embed.worker": here("./src/embed.worker.ts") },
  // Node's `process` sends transformers.js down its Node path (onnxruntime-node, which is not in this bundle and
  // whose vectors are only 0.99 cosine to the plugin's). Without it the library takes the browser path the plugin runs.
  define: { ...common.define, process: "undefined", "globalThis.process": "undefined" },
  outdir: out,
  outExtension: { ".js": ".mjs" },
  // The library is minified in its own dist; this keeps the worker's own code readable and the file smaller.
  minifySyntax: true,
  minifyWhitespace: true,
});
chmodSync(`${out}semantra.mjs`, 0o755);

// The WASM, exactly as onnxruntime-web ships it, from the copy transformers.js installs.
const require = createRequire(import.meta.url);
const library = require.resolve("@huggingface/transformers");
const nodeModules = library.slice(0, library.lastIndexOf(join("@huggingface", "transformers")));
const wasm = "ort-wasm-simd-threaded.asyncify.wasm";
copyFileSync(join(nodeModules, "onnxruntime-web", "dist", wasm), `${out}${wasm}`);
const version = JSON.parse(readFileSync(join(dirname(join(nodeModules, "onnxruntime-web", "dist", wasm)), "..", "package.json"), "utf8")).version;
console.log(`Copied ${wasm} from onnxruntime-web ${version}.`);
