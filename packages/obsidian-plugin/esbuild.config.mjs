// packages/obsidian-plugin/esbuild.config.mjs
// Both editions from one entry (plugin spec §2, R1, R37): `--edition=local` carries the static app
// (offline), `--edition=public` the app built against the hosted platform. Each bundles its own app
// library, styles and manifest.
//
// Similar (tickets 022, 037): the local edition copies the embedding Worker and onnxruntime's WASM
// beside main.js. The public edition ships neither (the store's release is main.js, manifest.json and
// styles.css): main.js carries the address, size and SHA-256 of each file it fetches on first use, from
// `packages/web/similarFiles.json`, and `scripts/checkDist.mjs` holds the line.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const edition = process.argv.find((arg) => arg.startsWith("--edition="))?.slice("--edition=".length) ?? "local";
if (edition !== "local" && edition !== "public") throw new Error(`Unknown edition "${edition}": use local or public.`);
const app = here(edition === "local" ? "../web/dist-plugin/" : "../web/dist-plugin-public/");
/** The hosted site's origin, read from its one home (`HOSTED_APP_ORIGIN`, `packages/web/src/shared/config/routes.ts`). */
const hostedOrigin = () => {
  const match = /export const HOSTED_APP_ORIGIN = "([^"]+)"/.exec(readFileSync(here("../web/src/shared/config/routes.ts"), "utf8"));
  if (!match) throw new Error("HOSTED_APP_ORIGIN is not in packages/web/src/shared/config/routes.ts.");
  return match[1];
};
/** The files the public edition fetches for Similar, by the names the app asks for (ticket 037). */
const similarPins = () => {
  const pins = JSON.parse(readFileSync(here("../web/similarFiles.json"), "utf8"));
  for (const name of ["semantra-embed-worker.js", "ort-wasm-simd-threaded.asyncify.wasm"]) {
    const pin = pins[name];
    if (!pin || !/^https:\/\//.test(pin.url) || !/^[0-9a-f]{64}$/.test(pin.sha256) || !(pin.bytes > 0)) {
      throw new Error(`packages/web/similarFiles.json has no valid pin for ${name}: run pnpm --filter web similar:pin.`);
    }
  }
  const origin = hostedOrigin();
  const worker = pins["semantra-embed-worker.js"];
  if (!worker.url.startsWith(`${origin}/`)) {
    throw new Error(`packages/web/similarFiles.json serves the worker from ${worker.url}, not from ${origin}: run pnpm --filter web similar:pin.`);
  }
  return pins;
};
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
    __SEMANTRA_SIMILAR__: edition === "public" ? JSON.stringify(similarPins()) : "null",
  },
  tsconfig: here("./tsconfig.json"),
  banner: { js: `/*!\n${notice}\n*/` },
  legalComments: "inline",
  minify: true,
  logLevel: "info",
});

writeFileSync(`${out}styles.css`, `/*!\n${notice}\n*/\n${readFileSync(`${app}semantra-app.css`, "utf8")}`);
copyFileSync(here(edition === "local" ? "./manifest.local.json" : "./public/manifest.json"), `${out}manifest.json`);

// Similar's Worker and its WASM (ticket 022), when the app build made them: separate files the plugin
// reads from its folder on first use, so main.js stays small. The local edition must have them.
const SIMILAR_FILES = ["semantra-embed-worker.js", "ort-wasm-simd-threaded.asyncify.wasm"];
for (const name of SIMILAR_FILES) {
  if (existsSync(`${app}${name}`)) copyFileSync(`${app}${name}`, `${out}${name}`);
  else if (edition === "local") throw new Error(`${app}${name} is missing: run pnpm --filter web build:plugin-app first.`);
  else rmSync(`${out}${name}`, { force: true });
}
