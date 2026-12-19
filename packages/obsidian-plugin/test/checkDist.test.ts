 
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { afterEach, describe, expect, it } from "vitest";

/** `scripts/checkDist.mjs public` on a folder of made-up output (ticket 037's gate on what the store receives). */
const plugin = fileURLToPath(new URL("..", import.meta.url));
const folders: string[] = [];
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

// Ticket 294: the worker rides inside main.js, as esbuild prints a string (this one needs no escape).
const WORKER = "self.onmessage=()=>{new InferenceSession(huggingface.co)};";
const WORKER_FILE = `semantra-embed-worker.${sha(WORKER).slice(0, 12)}.js`;
const URL_WASM = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.0.0/dist/ort.wasm";
const pins: Record<string, { url?: string; sha256: string; bytes: number }> = {
  "semantra-embed-worker.js": { sha256: sha(WORKER), bytes: WORKER.length },
  "ort-wasm-simd-threaded.asyncify.wasm": { url: URL_WASM, sha256: sha("wasm"), bytes: 4 },
};
const MAIN = `var w="${WORKER}",c="${URL_WASM}",d="${pins["ort-wasm-simd-threaded.asyncify.wasm"]!.sha256}";`;

const check = (release: Record<string, string>, options: { served?: Record<string, string>; pins?: typeof pins } = {}) => {
  const root = mkdtempSync(join(tmpdir(), "semantra-dist-"));
  folders.push(root);
  const dir = join(root, "public");
  const served = join(root, "served");
  mkdirSync(dir);
  mkdirSync(served);
  for (const [name, text] of Object.entries(release)) writeFileSync(join(dir, name), text);
  for (const [name, text] of Object.entries(options.served ?? { [WORKER_FILE]: WORKER })) writeFileSync(join(served, name), text);
  const pinsFile = join(root, "pins.json");
  writeFileSync(pinsFile, JSON.stringify(options.pins ?? pins));
  const run = spawnSync(process.execPath, ["scripts/checkDist.mjs", "public", dir, "--pins", pinsFile, "--served", served], { cwd: plugin, encoding: "utf8" });
  return { ok: run.status === 0, output: `${run.stdout}${run.stderr}` };
};
const release = (main = MAIN) => ({ "main.js": main, "manifest.json": "{}", "styles.css": "" });

describe("checkDist public (tickets 037, 294)", () => {
  afterEach(() => {
    for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("passes a release of main.js, manifest.json and styles.css that carries the worker and pins the WASM", () => {
    const result = check(release());
    expect(result.output).toContain("the pinned worker inside, no WASM or model inside");
    expect(result.ok).toBe(true);
  });

  it("refuses a main.js without the pinned worker, or with another one", () => {
    const missing = check(release(MAIN.replace(`var w="${WORKER}",`, "var ")));
    expect(missing.ok).toBe(false);
    expect(missing.output).toContain("main.js does not carry the pinned worker");
    const changed = check(release(MAIN.replace("new InferenceSession", "fetch")));
    expect(changed.ok).toBe(false);
    expect(changed.output).toContain("main.js does not carry the pinned worker");
  });

  it("refuses pins that give the worker a download address", () => {
    const worker = { ...pins["semantra-embed-worker.js"]!, url: "https://cdn.jsdelivr.net/gh/DanAmador/semantra@0123456789abcdef0123456789abcdef01234567/w.js" };
    const result = check(release(), { pins: { ...pins, "semantra-embed-worker.js": worker } });
    expect(result.ok).toBe(false);
    expect(result.output).toContain("it is bundled, never downloaded");
  });

  it("refuses a worker or WASM file beside main.js", () => {
    for (const beside of ["semantra-embed-worker.js", "ort-wasm-simd-threaded.asyncify.wasm"]) {
      const result = check({ ...release(), [beside]: "x" });
      expect(result.ok).toBe(false);
      expect(result.output).toContain("never shipped beside it");
    }
  });

  it("refuses a WASM inside main.js, as base64 or as escaped bytes", () => {
    for (const leak of ["AGFzbQEAAAABGAVgAX8", "\\0asm\\x01\\0\\0\\0"]) {
      const result = check(release(`${MAIN}var x="${leak}";`));
      expect(result.ok).toBe(false);
      expect(result.output).toContain("main.js carries an inlined WebAssembly binary");
    }
  });

  it("refuses a model file inside main.js: it weighs more than an app and its worker", () => {
    const result = check(release(`${MAIN}//${"x".repeat(10_000_001)}`));
    expect(result.ok).toBe(false);
    expect(result.output).toContain("something large is bundled in it");
  });

  it("refuses a main.js that does not pin a file it must fetch", () => {
    const result = check(release(MAIN.replace(URL_WASM, "https://elsewhere.example/ort.wasm")));
    expect(result.ok).toBe(false);
    expect(result.output).toContain("main.js does not pin ort-wasm-simd-threaded.asyncify.wasm");
  });

  it("refuses a kept worker file that is not the pinned one, or is missing", () => {
    const changed = check(release(), { served: { [WORKER_FILE]: "another worker" } });
    expect(changed.ok).toBe(false);
    expect(changed.output).toContain("is not the pinned worker");
    const missing = check(release(), { served: {} });
    expect(missing.ok).toBe(false);
    expect(missing.output).toContain("the pinned worker cannot be checked");
  });

  it("fails on an empty or missing build", () => {
    const result = check({});
    expect(result.ok).toBe(false);
    expect(result.output).toContain("build first");
  });
});

// Ticket 292: the public edition is local only. Same list as the app's gate (web/scripts/localOnlyMarkers.mjs).
describe("checkDist public is local only (ticket 292)", () => {
  afterEach(() => {
    for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it.each([
    ["sign-in wording", 'var l="Sign in to Semantra";', "sign-in wording"],
    ["Save wording", 'var l="Save this Workspace";', "cloud Save wording"],
    ["Open in Semantra", 'var l="Open in Semantra";', "Open in Semantra"],
    ["a Supabase address", 'var u="https://abcdefghijklmnop.supabase.co";', "a Supabase project address"],
    ["a publishable key", 'var k="sb_publishable_madeUpKeyForTheTest";', "a Supabase publishable key"],
    ["our own server's address", 'var u="https://graph.drevolan.com/similar/worker.js";', "our hosted site's address"],
    ["sign-in code", "var c={exchangeCodeForSession(){}};", "Supabase's sign-in code"],
  ])("fails a main.js that carries %s", (_what, leak, says) => {
    const result = check(release(`${MAIN}${leak}`));
    expect(result.ok).toBe(false);
    expect(result.output).toContain(`main.js is local only, yet carries ${says}`);
  });

  // Real output: the release `build:public` wrote, checked as the store would receive it.
  const built = fileURLToPath(new URL("../dist/public/main.js", import.meta.url));
  it.skipIf(!existsSync(built))("passes the release build:public actually wrote", () => {
    const run = spawnSync(process.execPath, ["scripts/checkDist.mjs", "public"], { cwd: plugin, encoding: "utf8" });
    expect(`${run.stdout}${run.stderr}`).toContain("Plugin release OK");
    expect(run.status).toBe(0);
  });
});
