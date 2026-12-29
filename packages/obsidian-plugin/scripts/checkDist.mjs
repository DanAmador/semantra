#!/usr/bin/env node
// packages/obsidian-plugin/scripts/checkDist.mjs: the gate on the built plugin itself (tickets 037, 294).
//
// `check:plugin-app:public` (packages/web) holds the app library. This holds what the store receives:
// `dist/public/`. The release is main.js, manifest.json and styles.css. main.js carries Similar's
// embedding worker, exactly the pinned copy in `packages/web/public/similar/`, so the plugin downloads
// no script; it carries neither onnxruntime's WASM nor the model, which download at runtime, and the
// WASM is pinned in main.js by address and hash.
//
// Usage, from packages/obsidian-plugin: node scripts/checkDist.mjs public [dir] [--pins <file>] [--served <dir>]
// Exit 0: as expected. 1: not.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { transformSync } from "esbuild";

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

/**
 * main.js stays under this many bytes: past 5 MB Obsidian's store warns about the file (store-review 348).
 * `node scripts/bundleSize.mjs` says what fills it. A bundled WASM (27 MB) or model file cannot pass either.
 */
const MAX_MAIN_BYTES = 5_000_000;
/** What a WebAssembly binary leaves in a file that inlines it: its magic number, as base64 or as escaped bytes. */
const BANNED = [
  ["AGFzbQEAAAA", "an inlined WebAssembly binary (base64)"],
  ["\\0asm\\x01", "an inlined WebAssembly binary"],
];

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const problems = [];

const files = existsSync(dir) ? readdirSync(dir) : [];
if (files.length === 0) problems.push(`${dir} is empty or missing: build first (pnpm build:obsidian-public).`);
const allowed = ["main.js", "manifest.json", "styles.css"];
const stray = files.filter((file) => !allowed.includes(file));
if (stray.length > 0) problems.push(`the public release carries ${stray.join(", ")}: the worker rides inside main.js and the WASM is fetched at runtime, never shipped beside it`);
for (const file of allowed) if (files.length > 0 && !files.includes(file)) problems.push(`${file} is missing`);

if (files.includes("main.js")) {
  const main = readFileSync(join(dir, "main.js"), "utf8");
  const bytes = Buffer.byteLength(main);
  if (bytes >= MAX_MAIN_BYTES) problems.push(`main.js is ${bytes.toLocaleString("en")} bytes and must stay under ${MAX_MAIN_BYTES.toLocaleString("en")}: node scripts/bundleSize.mjs says what fills it`);
  for (const [text, what] of BANNED) if (main.includes(text)) problems.push(`main.js carries ${what} (${text}): the WASM is fetched at runtime, never bundled`);
  if (/require\(["'`](?:node:)?fs(?:\/promises)?["'`]\)/.test(main)) problems.push("main.js loads Node's fs: files go through Obsidian's adapter (vaultIndexEnv.ts)");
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
      // The worker has no address (ticket 294): it is inside main.js, checked below.
      if (name.endsWith(".js")) {
        if (pin.url) problems.push(`the pins give ${name} an address (${pin.url}): it is bundled, never downloaded`);
        continue;
      }
      for (const part of [pin.url, pin.sha256]) if (!main.includes(part)) problems.push(`main.js does not pin ${name}: ${part} is not in it, so Similar could not fetch it`);
    }
    // The worker inside main.js is the pinned one, byte for byte: esbuild prints its text as this string literal.
    const worker = Object.entries(pins).find(([name]) => name.endsWith(".js"))?.[1];
    const kept = worker && join(served, `semantra-embed-worker.${worker.sha256.slice(0, 12)}.js`);
    if (!worker) problems.push("the pins name no worker");
    else if (!existsSync(kept)) problems.push(`${kept} is missing: the pinned worker cannot be checked`);
    else if (statSync(kept).size !== worker.bytes || sha256(readFileSync(kept)) !== worker.sha256) problems.push(`${kept} is not the pinned worker: run pnpm --filter web similar:pin`);
    else {
      const literal = transformSync(`x=${JSON.stringify(readFileSync(kept, "utf8"))}`, { minify: true, charset: "utf8" }).code.trim().slice(2).replace(/;$/, "");
      if (!main.includes(literal)) problems.push(`main.js does not carry the pinned worker (${basename(kept)}): Similar would have nothing to run`);
    }
  }
}

if (problems.length > 0) {
  console.error(`Plugin release check failed (${dir}):\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
const main = statSync(join(dir, "main.js")).size;
console.log(`Plugin release OK: main.js (${(main / 1e6).toFixed(1)} MB), manifest.json, styles.css; the pinned worker inside, no WASM or model inside; the WASM is pinned in main.js.`);
