import { fileURLToPath, URL } from "node:url";

import { defineConfig } from "vite";

import { textEmbeddingOnly } from "./scripts/textEmbeddingOnly";
import { HOST_EMBED_FILES } from "./src/entities/query/lib/importedConnector/hostEmbed";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/**
 * Similar's Worker for the local plugin edition (ticket 022), built after the app
 * (`vite.plugin.config.mts`) into the same `dist-plugin/`: `semantra-embed-worker.js`, one ES module
 * with transformers.js and onnxruntime in it, and onnxruntime's WASM beside it under its own name. The
 * plugin copies both into its folder; the page reads them through the host on first use and starts
 * the Worker from a Blob URL (`hostEmbedRunner.ts`), so main.js stays the size it was.
 *
 * The WASM is emitted, not inlined (`assetsInlineLimit: 0`): onnxruntime's `new URL(<wasm>,
 * import.meta.url)` makes Vite copy the file under `[name][extname]`. The Worker never fetches it by
 * that URL; it gets the bytes in its first task.
 */
export default defineConfig({
  envDir: here("./plugin-env"),
  publicDir: false,
  // The library's other tasks (images, speech, text generation) stay out of main.js.
  plugins: [textEmbeddingOnly()],
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  resolve: {
    alias: { "@": here("./src") },
    conditions: ["import", "module", "browser", "default"],
  },
  build: {
    target: "es2022",
    outDir: "dist-plugin",
    // The app's build ran first into the same folder.
    emptyOutDir: false,
    assetsInlineLimit: 0,
    modulePreload: false,
    copyPublicDir: false,
    reportCompressedSize: false,
    rollupOptions: {
      input: here("./src/entities/query/lib/importedConnector/hostEmbed.worker.ts"),
      preserveEntrySignatures: false,
      output: {
        format: "es",
        inlineDynamicImports: true,
        entryFileNames: HOST_EMBED_FILES.script,
        assetFileNames: "[name][extname]",
      },
    },
  },
});
