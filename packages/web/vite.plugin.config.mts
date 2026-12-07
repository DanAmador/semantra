import { fileURLToPath, URL } from "node:url";

import react from "@vitejs/plugin-react";
import autoprefixer from "autoprefixer";
import tailwindcss from "tailwindcss";
import { defineConfig, loadEnv, transformWithEsbuild, type Plugin } from "vite";

import { privateConnectorPacksPlugin } from "./privateConnectorBuild.js";
import { missingPublicEnv } from "./scripts/pluginBuildEnv";
import { scopeToRoot } from "./scripts/scopeToRoot";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

const NO_SIMILAR = "\0semantra-no-similar-worker";

/**
 * Every Worker is inline in this build, and the embed Worker is not in it at all.
 *
 * Each runner picks `import.meta.env.PROD ? new InlineXWorker() : new ModuleXWorker()`. Vite emits a
 * Worker's chunk when it transforms the `?worker` import, before the bundler drops the dead branch,
 * so the module variant would still land beside the library as a loose file. Sending every `?worker`
 * to `?worker&inline` makes both branches one Worker, so nothing is emitted beside the file.
 *
 * The tab's embed Worker carries transformers.js (about 70 MB with its WASM inlined): it is never in
 * the plugin's app. Similar there reads its own Worker from the plugin folder (`hostEmbedRunner.ts`,
 * built by `vite.plugin.worker.config.mts`, ticket 022), and the tab's runner sits behind
 * `__SEMANTRA_EMBEDDED__`. The bundler still follows that import and Vite still emits the Worker, so it
 * resolves to a Worker that says why it cannot start.
 */
const inlineWorkersOnly = (): Plugin => ({
  name: "semantra-plugin-inline-workers",
  enforce: "pre",
  async resolveId(source, importer, options) {
    if (!/\?worker(&inline)?$/.test(source)) return null;
    if (/embed\.worker(\.ts)?\?worker/.test(source)) return NO_SIMILAR;
    if (source.endsWith("&inline")) return null;
    return this.resolve(`${source}&inline`, importer, { ...options, skipSelf: true });
  },
  load(id) {
    if (id !== NO_SIMILAR) return null;
    return 'export default class { constructor() { throw new Error("Similar is not in this build."); } }';
  },
});

/**
 * Minify the finished file whole, comments and whitespace included.
 *
 * Vite keeps whitespace and comments in an ES library build, for a consumer's bundler to tree-shake.
 * This file is the last stop, and its comments are the repository's own prose: a source comment that
 * names the private Connector's domain would ship in it. So Vite's minify is off and esbuild minifies
 * the one chunk here (the stylesheet is still minified by `cssMinify`).
 */
const minifyLibrary = (): Plugin => ({
  name: "semantra-plugin-minify-library",
  apply: "build",
  // generateBundle, not renderChunk: Vite's own transpile step prints the code again, with its
  // whitespace, after any renderChunk hook has run.
  async generateBundle(_options, bundle) {
    for (const [name, chunk] of Object.entries(bundle)) {
      if (chunk.type !== "chunk") continue;
      const out = await transformWithEsbuild(chunk.code, name, {
        minify: true,
        legalComments: "none",
        target: "es2022",
        format: "esm",
        sourcemap: false,
      });
      chunk.code = out.code;
      chunk.map = null;
    }
  },
});

/**
 * The app as one library file for the bundled Obsidian plugin (plugin spec §2): one ES module that
 * exports `mountSemantra`, with every dynamic import and every inline worker inside it, and one
 * stylesheet scoped under `.semantra-root:not(#\#)`. No `.env` (an empty env folder), no private
 * Connector (R35). Run with VITE_STATIC=true: MSW answers the API in process.
 *
 * Similar: on for both editions, its Worker never inside this library. The local edition (`--mode
 * production`, ticket 022, which supersedes R8 there) reads the Worker from its folder on first use. The
 * public edition (`--mode public`, ticket 037) asks once and then fetches the Worker, the WASM and the
 * model at runtime (`check:plugin-app:public` and the plugin's `check:dist:public` hold the line:
 * none of them is bundled). Off in any other mode.
 *
 * Two editions. `production`: the local edition (static, offline, run with VITE_STATIC=true), into
 * `dist-plugin/`. `public`: the public edition (spec R37, ticket 012), a production build that signs in
 * through Supabase and saves through the hosted platform, into `dist-plugin-public/`. It reads the
 * hosted site's three public values from `plugin-env/.env.public` (or the environment), sets no
 * VITE_STATIC, and has no private Connector and no Worker file (Similar's are fetched, ticket 037).
 */
export default defineConfig(({ mode }) => {
  const isPublic = mode === "public";
  if (isPublic) {
    const missing = missingPublicEnv(loadEnv(mode, here("./plugin-env"), "VITE_"));
    if (missing.length > 0) {
      throw new Error(`The public edition needs ${missing.join(", ")} in packages/web/plugin-env/.env.public.`);
    }
  }
  return {
    // The plugin's app includes no private Connector.
    plugins: [inlineWorkersOnly(), react(), minifyLibrary(), privateConnectorPacksPlugin([])],
    envDir: here("./plugin-env"),
    // The host serves no static files, so `public/` (the tab's popout page, samples, service worker) stays out.
    publicDir: false,
    define: {
      __SEMANTRA_MEANING__: JSON.stringify(mode === "production" || mode === "public"),
      __SEMANTRA_EMBEDDED__: "true",
      // Library mode leaves process.env alone; React must see production.
      "process.env.NODE_ENV": JSON.stringify("production"),
    },
    resolve: {
      alias: {
        "@": here("./src"),
        "@semantra/core": here("../core/dist"),
        "@semantra/core/storyGraph": here("../core/dist/storyGraph.js"),
      },
      conditions: ["import", "module", "browser", "default"],
    },
    css: { postcss: { plugins: [tailwindcss(), autoprefixer(), scopeToRoot()] } },
    // The inline Workers are built apart from the library, so they are minified the same way.
    worker: { format: "es", plugins: () => [minifyLibrary()] },
    build: {
      target: "es2022",
      outDir: isPublic ? "dist-plugin-public" : "dist-plugin",
      emptyOutDir: true,
      cssCodeSplit: false,
      assetsInlineLimit: () => true,
      minify: false,
      cssMinify: true,
      lib: {
        entry: here("./src/embed/mountSemantra.tsx"),
        formats: ["es"],
        fileName: () => "semantra-app.js",
        cssFileName: "semantra-app",
      },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  };
});
