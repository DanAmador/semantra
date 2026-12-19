#!/usr/bin/env node
// packages/obsidian-plugin/scripts/checkDist.mjs: the gate on the built plugin itself (ticket 037).
//
// `check:plugin-app:public` (packages/web) holds the app library. This holds what the store receives:
// `dist/public/`. The public edition fetches Similar's embedding worker, onnxruntime's WASM and the
// model at runtime and bundles none of them, so the release is main.js, manifest.json and styles.css,
// main.js carries no library and no model, and each fetched file is pinned in main.js by address,
// size and hash, with the worker the hosted site serves being the pinned one.
//
// Usage, from packages/obsidian-plugin: node scripts/checkDist.mjs public [dir] [--pins <file>] [--served <dir>]
// Exit 0: as expected. 1: not.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { localOnlyLeaks } from "../../web/scripts/localOnlyMarkers.mjs";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const [edition, givenDir] = args.filter((arg, at) => !arg.startsWith("--") && args[at - 1] !== "--pins" && args[at - 1] !== "--served");
if (edition !== "public") {
  console.error("Usage: node scripts/checkDist.mjs public [dir] [--pins <file>] [--served <dir>]");
  process.exit(1);
}
const dir = resolve(givenDir ?? here("../dist/public"));
const pinsFile = resolve(flag("--pins") ?? here("../../web/similarFiles.json"));
const served = resolve(flag("--served") ?? here("../../web/public/similar"));

/** The most main.js may weigh: the app is about 5 MB; a bundled WASM would add 27 MB, a model 135 MB. */
const MAX_MAIN_BYTES = 10_000_000;
/** What only the model's library, its runtime or the model's host leave in a file that carries them. */
const BANNED = [
  ["@huggingface/transformers", "the model library"],
  ["InferenceSession", "onnxruntime's API"],
  ["huggingface.co", "the model's host"],
  ["AGFzbQEAAAA", "an inlined WebAssembly binary (base64)"],
];

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const problems = [];

const files = existsSync(dir) ? readdirSync(dir) : [];
if (files.length === 0) problems.push(`${dir} is empty or missing: build first (pnpm build:obsidian-public).`);
const allowed = ["main.js", "manifest.json", "styles.css"];
const stray = files.filter((file) => !allowed.includes(file));
if (stray.length > 0) problems.push(`the public release carries ${stray.join(", ")}: Similar's files are fetched at runtime, never shipped with the plugin`);
for (const file of allowed) if (files.length > 0 && !files.includes(file)) problems.push(`${file} is missing`);

if (files.includes("main.js")) {
  const main = readFileSync(join(dir, "main.js"), "utf8");
  if (main.length > MAX_MAIN_BYTES) problems.push(`main.js is ${(main.length / 1e6).toFixed(1)} MB, over ${MAX_MAIN_BYTES / 1e6} MB: something large is bundled in it`);
  for (const [text, what] of BANNED) if (main.includes(text)) problems.push(`main.js carries ${what} (${text}): it belongs in the files Similar fetches, never in the plugin`);
  if (/service_role|sb_secret_/i.test(main)) problems.push("main.js carries a service key");
  // The public edition is local only (ticket 292): the same list the app's gate reads.
  for (const leak of localOnlyLeaks(main)) problems.push(`main.js is local only, yet carries ${leak}`);

  let pins = null;
  try {
    pins = JSON.parse(readFileSync(pinsFile, "utf8"));
  } catch {
    problems.push(`${pinsFile} is missing or unreadable: run pnpm --filter web similar:pin`);
  }
  if (pins) {
    for (const [name, pin] of Object.entries(pins)) {
      for (const part of [pin.url, pin.sha256]) if (!main.includes(part)) problems.push(`main.js does not pin ${name}: ${part} is not in it, so Similar could not fetch it`);
    }
    // The worker the hosted site serves is the pinned one: public/similar/ is deployed with the site.
    const worker = Object.entries(pins).find(([name]) => name.endsWith(".js"))?.[1];
    if (worker) {
      const kept = join(served, basename(worker.url));
      if (!existsSync(kept)) problems.push(`${kept} is missing: the hosted site would not serve the pinned worker`);
      else if (statSync(kept).size !== worker.bytes || sha256(readFileSync(kept)) !== worker.sha256) problems.push(`${kept} is not the pinned worker: run pnpm --filter web similar:pin`);
    }
  }
}

if (problems.length > 0) {
  console.error(`Plugin release check failed (${dir}):\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
const main = statSync(join(dir, "main.js")).size;
console.log(`Plugin release OK: main.js (${(main / 1e6).toFixed(1)} MB), manifest.json, styles.css; no worker, runtime or model inside; Similar's files are pinned in main.js.`);
