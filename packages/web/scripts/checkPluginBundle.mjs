#!/usr/bin/env node
// packages/web/scripts/checkPluginBundle.mjs: the gate on the plugin's app build (plugin spec §2).
// Usage, from packages/web: node scripts/checkPluginBundle.mjs [dist-plugin] [--public]
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import postcss from "postcss";

import { localOnlyLeaks } from "./localOnlyMarkers.mjs";

const isPublic = process.argv.includes("--public");
const dir = process.argv.slice(2).find((arg) => !arg.startsWith("--")) ?? (isPublic ? "dist-plugin-public" : "dist-plugin");
const SCOPE = ".semantra-root:not(#\\#)";
// Similar's Worker and its WASM (ticket 022): built beside the app for the local edition, read by the
// plugin on first use. They are the only place transformers.js and onnxruntime live. The public edition's
// app has neither beside it: the plugin build puts the pinned Worker inside main.js (ticket 294) and the
// WASM is fetched at runtime, pinned by hash (`similarFiles.json`); the plugin's own gate
// (`packages/obsidian-plugin/scripts/checkDist.mjs`) holds main.js to that.
const WORKER = "semantra-embed-worker.js";
const WASM = "ort-wasm-simd-threaded.asyncify.wasm";
const files = readdirSync(dir);
const js = files.filter((file) => file.endsWith(".js") && file !== WORKER);
const css = files.filter((file) => file.endsWith(".css"));
const problems = [];
if (js.length !== 1) problems.push(`expected one app .js in ${dir}, found: ${js.join(", ") || "none"}`);
if (css.length !== 1) problems.push(`expected one .css in ${dir}, found: ${css.join(", ") || "none"}`);
const hasWorker = files.includes(WORKER);
if (hasWorker !== files.includes(WASM)) problems.push(`${WORKER} and ${WASM} ship together, found only one of them`);
const known = new Set([...js, ...css, WORKER, WASM]);
const stray = files.filter((file) => !known.has(file));
if (stray.length > 0) problems.push(`unexpected files in ${dir}: ${stray.join(", ")}`);

const code = js[0] ? readFileSync(join(dir, js[0]), "utf8") : "";
// The model's library and its runtime never ride in the app: Similar's Worker is a separate file.
for (const banned of ["onnxruntime", "@huggingface/transformers", "huggingface.co"]) {
  if (code.includes(banned)) problems.push(`the app carries ${banned}: it belongs in ${WORKER} only`);
}
// The public edition's Worker is the pinned one the plugin build bundles (ticket 294) and its WASM is
// fetched at runtime (ticket 037, which supersedes R8): a Worker or WASM built beside the app is neither.
if (isPublic && (hasWorker || files.includes(WASM))) {
  problems.push(
    `the public edition's app has Similar's files beside it (${[WORKER, WASM].filter((file) => files.includes(file)).join(", ")}): the plugin bundles the pinned Worker and fetches the WASM instead`,
  );
}
// Both editions ask the host for the Worker by name, and the app is built with Similar on. A build that
// never names it has Similar off (the meaning flag), which the public edition must not silently lose.
if (js[0] && !code.includes(WORKER)) problems.push(`the app never asks for ${WORKER}: Similar is off in this build`);
if (hasWorker) {
  const worker = readFileSync(join(dir, WORKER), "utf8");
  for (const needed of ["onnxruntime", "huggingface.co"]) {
    if (!worker.includes(needed)) problems.push(`${WORKER} does not carry ${needed}`);
  }
  // One ES module started from a Blob URL: a static import would resolve against blob: and fail.
  if (/^\s*import\s*[\w{*]|[;}]\s*import\s*[\w{*][^(]*from\s*["']/m.test(worker)) problems.push(`${WORKER} has a static import`);
}
if (isPublic && /service_role|sb_secret_/i.test(code)) problems.push("the public edition carries a service key");
// The public edition is local only (ticket 292): no sign-in, Save, Share or Supabase, in code or in words.
if (isPublic) for (const leak of localOnlyLeaks(code)) problems.push(`the public edition is local only, yet carries ${leak}`);
if (!/export\s*\{[^}]*mountSemantra/.test(code)) problems.push("the app does not export mountSemantra");

const sheet = css[0] ? postcss.parse(readFileSync(join(dir, css[0]), "utf8")) : postcss.parse("");
sheet.walkRules((rule) => {
  if (rule.parent?.type === "atrule" && /keyframes$/i.test(rule.parent.name)) return;
  for (const selector of rule.selectors) {
    if (!selector.startsWith(SCOPE)) problems.push(`unscoped selector: ${selector}`);
  }
});
sheet.walkAtRules(/keyframes$/i, (rule) => {
  if (!rule.params.startsWith("semantra-")) problems.push(`keyframes not renamed: ${rule.params}`);
});

if (problems.length > 0) {
  console.error(`Plugin app bundle check failed:\n- ${problems.slice(0, 40).join("\n- ")}`);
  process.exit(1);
}
execFileSync(process.execPath, ["scripts/checkPublicBundle.mjs", dir], { stdio: "inherit" });
const size = (file) => `${(statSync(join(dir, file)).size / 1e6).toFixed(1)} MB`;
const similar = hasWorker
  ? `; Similar: ${WORKER} (${size(WORKER)}), ${WASM} (${size(WASM)})`
  : isPublic
    ? "; Similar: the plugin bundles the pinned Worker, the WASM is fetched at runtime"
    : "; no Similar";
console.log(`Plugin app bundle OK: ${js[0]} (${(code.length / 1e6).toFixed(1)} MB), ${css[0]}${similar}.`);
