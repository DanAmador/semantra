#!/usr/bin/env node
// packages/web/scripts/similarFiles.mjs: the files the public Obsidian edition fetches for Similar (ticket 037).
//
// The store's release is main.js, manifest.json and styles.css, so the embedding worker (about 0.6 MB)
// and onnxruntime's WASM (about 27 MB) are not in the plugin: it asks once, fetches them, and checks each
// against the SHA-256 pinned in `similarFiles.json`, which the plugin build writes into main.js.
//
//   node scripts/similarFiles.mjs pin      build the worker, copy it to public/similar/ under its hash, write the pins
//   node scripts/similarFiles.mjs check    rebuild the worker and fail if it is not the pinned one (run by build:obsidian-public)
//   node scripts/similarFiles.mjs hosting  fetch the pinned addresses and fail if what is served is not what is pinned
//
// The worker is served by jsDelivr's GitHub mirror from the public repo at the commit that holds it (a commit
// sha cannot move; public/similar/ keeps every pinned worker); the WASM is the unmodified file of the
// onnxruntime-web npm package, served by jsDelivr. The plugin never contacts our own server.
// Exit 0: as expected. 1: not.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("..", import.meta.url));
const PINS = join(web, "similarFiles.json");
const SERVED = join(web, "public", "similar");
/** What the app asks the host for (`HOST_EMBED_FILES`); a test holds these equal. */
const SCRIPT = "semantra-embed-worker.js";
const WASM = "ort-wasm-simd-threaded.asyncify.wasm";
const REPO = "DanAmador/semantra";
const GIT = (...args) => execFileSync("git", args, { cwd: web, encoding: "utf8" }).trim();
/** The worker's address on jsDelivr's GitHub mirror at `commit`; `file` is its path from the repo root. */
const workerUrl = (commit, file) => `https://cdn.jsdelivr.net/gh/${REPO}@${commit}/${file}`;
/** The commit that holds `public/similar/<name>`, and the file's path from the repo root; refuses a file that is not committed. */
const committed = (name) => {
  const file = join(SERVED, name);
  try {
    const path = GIT("ls-files", "--full-name", "--error-unmatch", file);
    if (GIT("status", "--porcelain", "--", file) !== "") throw new Error("changed since its commit");
    return { commit: GIT("log", "-1", "--format=%H", "--", file), path };
  } catch (error) {
    throw new Error(`${file} is not committed (${error.message.split("\n")[0]}): commit the worker file first, then pin.`);
  }
};

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** The onnxruntime-web the model library resolves: its version, and its WASM exactly as npm ships it. */
const runtimePackage = () => {
  const library = createRequire(import.meta.url).resolve("@huggingface/transformers");
  // The package does not export its own package.json; its dependency sits beside it in node_modules.
  const marker = join("@huggingface", "transformers");
  const root = join(library.slice(0, library.lastIndexOf(marker)), "onnxruntime-web");
  return { version: JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version, wasm: readFileSync(join(root, "dist", WASM)) };
};

/** The worker built the way the plugin builds it, into a folder of its own. */
const buildWorker = () => {
  const out = mkdtempSync(join(tmpdir(), "semantra-similar-"));
  execFileSync("pnpm", ["exec", "vite", "build", "--config", "vite.plugin.worker.config.mts", "--outDir", out], { cwd: web, stdio: "pipe" });
  return { out, script: readFileSync(join(out, SCRIPT)), wasm: readFileSync(join(out, WASM)) };
};

const pinsFrom = ({ script, wasm, version, workerAt }) => ({
  [SCRIPT]: { url: workerAt, sha256: sha256(script), bytes: script.byteLength },
  [WASM]: { url: `https://cdn.jsdelivr.net/npm/onnxruntime-web@${version}/dist/${WASM}`, sha256: sha256(wasm), bytes: wasm.byteLength },
});

const readPins = () => JSON.parse(readFileSync(PINS, "utf8"));
const servedName = (pin) => pin.url.slice(pin.url.lastIndexOf("/") + 1);

const command = process.argv[2];
const problems = [];

if (command === "pin" || command === "check") {
  const built = buildWorker();
  try {
    const npm = runtimePackage();
    if (sha256(built.wasm) !== sha256(npm.wasm)) {
      problems.push(`the WASM the build wrote is not the file onnxruntime-web ${npm.version} ships, so jsDelivr cannot serve it`);
    }
    const name = `semantra-embed-worker.${sha256(built.script).slice(0, 12)}.js`;
    let workerAt = "";
    if (command === "pin") {
      mkdirSync(SERVED, { recursive: true });
      if (!existsSync(join(SERVED, name))) copyFileSync(join(built.out, SCRIPT), join(SERVED, name));
      try {
        const { commit, path } = committed(name);
        workerAt = workerUrl(commit, path);
      } catch (error) {
        problems.push(error.message);
      }
    } else {
      // The commit is the one already pinned: a commit does not change when the worker file is re-read.
      const pinnedUrl = existsSync(PINS) ? readPins()[SCRIPT]?.url ?? "" : "";
      workerAt = pinnedUrl.replace(/^(https:\/\/cdn\.jsdelivr\.net\/gh\/[^@]+@[0-9a-f]{40}\/).*$/, `$1packages/web/public/similar/${name}`);
    }
    const pins = pinsFrom({ script: built.script, wasm: built.wasm, version: npm.version, workerAt });
    if (command === "pin") {
      if (problems.length === 0) {
        writeFileSync(PINS, `${JSON.stringify(pins, null, 2)}\n`);
        console.log(`Pinned ${SCRIPT} (${pins[SCRIPT].bytes} bytes) as ${servedName(pins[SCRIPT])}, and ${WASM} from onnxruntime-web ${npm.version}.`);
        console.log("Commit similarFiles.json. Older worker files in public/similar/ keep serving plugins built against them.");
      }
    } else {
      const pinned = existsSync(PINS) ? readPins() : null;
      if (!pinned) problems.push("similarFiles.json is missing");
      else {
        for (const name of [SCRIPT, WASM]) {
          if (JSON.stringify(pinned[name]) !== JSON.stringify(pins[name])) {
            problems.push(`${name} is not the pinned one: pinned ${pinned[name]?.sha256 ?? "nothing"}, built ${pins[name].sha256}`);
          }
        }
        const kept = pinned[SCRIPT] && join(SERVED, servedName(pinned[SCRIPT]));
        if (!kept || !existsSync(kept) || sha256(readFileSync(kept)) !== pinned[SCRIPT].sha256) {
          problems.push(`public/similar/ does not hold the pinned worker, so jsDelivr would not serve it`);
        } else {
          // The pinned commit must hold exactly that file, or jsDelivr serves something else (or nothing).
          const commit = /@([0-9a-f]{40})\//.exec(pinned[SCRIPT].url)?.[1];
          try {
            const blob = execFileSync("git", ["show", `${commit}:packages/web/public/similar/${servedName(pinned[SCRIPT])}`], { cwd: web, maxBuffer: 1 << 26 });
            if (sha256(blob) !== pinned[SCRIPT].sha256) problems.push(`commit ${commit} holds a different worker than the pinned one`);
          } catch {
            problems.push(`commit ${commit} does not hold the pinned worker: run pnpm --filter web similar:pin`);
          }
        }
        if (problems.length === 0) console.log(`Similar's pinned files match this build (${SCRIPT} ${pins[SCRIPT].sha256.slice(0, 12)}).`);
      }
    }
  } finally {
    rmSync(built.out, { recursive: true, force: true });
  }
} else if (command === "hosting") {
  const pins = readPins();
  for (const name of [SCRIPT, WASM]) {
    const pin = pins[name];
    const response = await fetch(pin.url, { headers: { origin: "app://obsidian.md" } });
    if (!response.ok) {
      problems.push(`${pin.url} answered ${response.status}`);
      continue;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength !== pin.bytes || sha256(bytes) !== pin.sha256) problems.push(`${pin.url} is not the pinned file (${bytes.byteLength} bytes, ${sha256(bytes)})`);
    const allowed = response.headers.get("access-control-allow-origin");
    if (allowed !== "*" && allowed !== "app://obsidian.md") problems.push(`${pin.url} sends no CORS header for Obsidian's window (got ${allowed ?? "none"})`);
    if (problems.length === 0) console.log(`OK  ${pin.url}`);
  }
} else {
  console.error("Usage: node scripts/similarFiles.mjs pin | check | hosting");
  process.exit(1);
}

if (problems.length > 0) {
  console.error(`Similar's files: ${command} failed:\n- ${problems.join("\n- ")}`);
  if (command === "check") console.error("Run `pnpm --filter web similar:pin` and commit similarFiles.json and public/similar/.");
  process.exit(1);
}
