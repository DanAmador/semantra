// packages/obsidian-plugin/esbuild.config.mjs
// Both editions from one entry (plugin spec §2, R1, R37): `--edition=local` carries the static app
// (offline), `--edition=public` the app built against the hosted platform. Each bundles its own app
// library, styles and manifest.
//
// Similar (tickets 022, 037, 294): the local edition copies the embedding Worker and onnxruntime's WASM
// beside main.js. The public edition's release is main.js, manifest.json and styles.css: main.js carries
// the Worker itself (the pinned copy in `packages/web/public/similar/`, so the plugin downloads no script),
// and the address, size and SHA-256 of the WASM it fetches on first use, from `packages/web/similarFiles.json`.
// `scripts/checkDist.mjs` holds the line.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const edition = process.argv.find((arg) => arg.startsWith("--edition="))?.slice("--edition=".length) ?? "local";
if (edition !== "local" && edition !== "public") throw new Error(`Unknown edition "${edition}": use local or public.`);
const app = here(edition === "local" ? "../web/dist-plugin/" : "../web/dist-plugin-public/");
const WORKER = "semantra-embed-worker.js";
const WASM = "ort-wasm-simd-threaded.asyncify.wasm";
/**
 * Similar in the public edition, by the names the app asks for: the WASM's pin (ticket 037), fetched on
 * first use, and the Worker's text (ticket 294), bundled once it matches its pin.
 */
const publicSimilar = () => {
  const pins = JSON.parse(readFileSync(here("../web/similarFiles.json"), "utf8"));
  for (const name of [WORKER, WASM]) {
    const pin = pins[name];
    if (!pin || !/^[0-9a-f]{64}$/.test(pin.sha256) || !(pin.bytes > 0)) {
      throw new Error(`packages/web/similarFiles.json has no valid pin for ${name}: run pnpm --filter web similar:pin.`);
    }
  }
  if (!/^https:\/\/cdn\.jsdelivr\.net\/npm\//.test(pins[WASM].url)) throw new Error(`packages/web/similarFiles.json fetches the WASM from ${pins[WASM].url}, not from jsDelivr's npm mirror.`);
  if ("url" in pins[WORKER]) throw new Error("packages/web/similarFiles.json gives the worker an address: it is bundled, never downloaded. Run pnpm --filter web similar:pin.");
  const file = here(`../web/public/similar/semantra-embed-worker.${pins[WORKER].sha256.slice(0, 12)}.js`);
  const bytes = existsSync(file) ? readFileSync(file) : null;
  if (!bytes || bytes.byteLength !== pins[WORKER].bytes || createHash("sha256").update(bytes).digest("hex") !== pins[WORKER].sha256) {
    throw new Error(`${file} is missing or is not the pinned worker: run pnpm --filter web similar:pin.`);
  }
  return { pins: { [WASM]: pins[WASM] }, worker: bytes.toString("utf8") };
};
const similar = edition === "public" ? publicSimilar() : null;
const out = here(edition === "local" ? "./dist/local/" : "./dist/public/");
mkdirSync(out, { recursive: true });

// dockview's MIT notice rides in every bundle that carries the app (docked layout guard rail 3).
const notice = readFileSync(here("../web/THIRD_PARTY_NOTICES.txt"), "utf8").replaceAll("*/", "* /");

await build({
  entryPoints: [here("./src/bundled/main.ts")],
  bundle: true,
  format: "cjs",
  platform: "browser",
  target: "es2022",
  outfile: `${out}main.js`,
  // `fs` and `os` stay runtime requires (ticket 031): the plugin writes the vault's vector index with Node's fs, both
  // manifests being desktop only, and `platform: "browser"` would not resolve them. Only `nodeIndexEnv.ts` imports them.
  external: ["obsidian", "electron", "fs", "os", "@codemirror/*", "@lezer/*"],
  alias: { "@semantra/app": `${app}semantra-app.js` },
  define: {
    __SEMANTRA_EDITION__: JSON.stringify(edition),
    __SEMANTRA_SIMILAR__: JSON.stringify(similar?.pins ?? null),
    __SEMANTRA_WORKER__: JSON.stringify(similar?.worker ?? null),
  },
  tsconfig: here("./tsconfig.json"),
  banner: { js: `/*!\n${notice}\n*/` },
  legalComments: "inline",
  minify: true,
  // Letters stay letters: escaped as \uXXXX they take up to three times the bytes (the 5 MB line, checkDist.mjs).
  charset: "utf8",
  logLevel: "info",
});

writeFileSync(`${out}styles.css`, `/*!\n${notice}\n*/\n${readFileSync(`${app}semantra-app.css`, "utf8")}\n${readFileSync(here("./src/plugin.css"), "utf8")}`);
copyFileSync(here(edition === "local" ? "./manifest.local.json" : "./public/manifest.json"), `${out}manifest.json`);

// Similar's Worker and its WASM (ticket 022), when the app build made them: separate files the plugin
// reads from its folder on first use, so main.js stays small. The local edition must have them.
for (const name of [WORKER, WASM]) {
  if (existsSync(`${app}${name}`)) copyFileSync(`${app}${name}`, `${out}${name}`);
  else if (edition === "local") throw new Error(`${app}${name} is missing: run pnpm --filter web build:plugin-app first.`);
  else rmSync(`${out}${name}`, { force: true });
}
