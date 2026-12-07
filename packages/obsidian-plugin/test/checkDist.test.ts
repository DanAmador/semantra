 
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { afterEach, describe, expect, it } from "vitest";

/** `scripts/checkDist.mjs public` on a folder of made-up output (ticket 037's gate on what the store receives). */
const plugin = fileURLToPath(new URL("..", import.meta.url));
const folders: string[] = [];
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

const WORKER = "self.onmessage=()=>{};";
const URL_WORKER = "https://graph.drevolan.com/similar/semantra-embed-worker.abc.js";
const URL_WASM = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.0.0/dist/ort.wasm";
const pins = {
  "semantra-embed-worker.js": { url: URL_WORKER, sha256: sha(WORKER), bytes: WORKER.length },
  "ort-wasm-simd-threaded.asyncify.wasm": { url: URL_WASM, sha256: sha("wasm"), bytes: 4 },
};
const MAIN = `var a="${URL_WORKER}",b="${pins["semantra-embed-worker.js"].sha256}",c="${URL_WASM}",d="${pins["ort-wasm-simd-threaded.asyncify.wasm"].sha256}";`;

const check = (release: Record<string, string>, options: { served?: Record<string, string> } = {}) => {
  const root = mkdtempSync(join(tmpdir(), "semantra-dist-"));
  folders.push(root);
  const dir = join(root, "public");
  const served = join(root, "served");
  mkdirSync(dir);
  mkdirSync(served);
  for (const [name, text] of Object.entries(release)) writeFileSync(join(dir, name), text);
  for (const [name, text] of Object.entries(options.served ?? { "semantra-embed-worker.abc.js": WORKER })) writeFileSync(join(served, name), text);
  const pinsFile = join(root, "pins.json");
  writeFileSync(pinsFile, JSON.stringify(pins));
  const run = spawnSync(process.execPath, ["scripts/checkDist.mjs", "public", dir, "--pins", pinsFile, "--served", served], { cwd: plugin, encoding: "utf8" });
  return { ok: run.status === 0, output: `${run.stdout}${run.stderr}` };
};
const release = (main = MAIN) => ({ "main.js": main, "manifest.json": "{}", "styles.css": "" });

describe("checkDist public (ticket 037)", () => {
  afterEach(() => {
    for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("passes a release of main.js, manifest.json and styles.css that pins what it fetches", () => {
    const result = check(release());
    expect(result.output).toContain("no worker, runtime or model inside");
    expect(result.ok).toBe(true);
  });

  it("refuses a bundled worker or WASM beside main.js", () => {
    for (const bundled of ["semantra-embed-worker.js", "ort-wasm-simd-threaded.asyncify.wasm"]) {
      const result = check({ ...release(), [bundled]: "x" });
      expect(result.ok).toBe(false);
      expect(result.output).toContain("fetched at runtime, never shipped with the plugin");
    }
  });

  it("refuses a model library, a runtime, the model's host or a base64 WASM inside main.js", () => {
    for (const leak of ["@huggingface/transformers", "InferenceSession", "huggingface.co", "AGFzbQEAAAABGAVgAX8"]) {
      const result = check(release(`${MAIN}var x="${leak}";`));
      expect(result.ok).toBe(false);
      expect(result.output).toContain("main.js carries");
    }
  });

  it("refuses a main.js that has grown past what an app weighs", () => {
    const result = check(release(`${MAIN}//${"x".repeat(10_000_001)}`));
    expect(result.ok).toBe(false);
    expect(result.output).toContain("something large is bundled in it");
  });

  it("refuses a main.js that does not pin a file it must fetch", () => {
    const result = check(release(MAIN.replace(URL_WASM, "https://elsewhere.example/ort.wasm")));
    expect(result.ok).toBe(false);
    expect(result.output).toContain("main.js does not pin ort-wasm-simd-threaded.asyncify.wasm");
  });

  it("refuses a hosted worker that is not the pinned one, or is missing", () => {
    const changed = check(release(), { served: { "semantra-embed-worker.abc.js": "another worker" } });
    expect(changed.ok).toBe(false);
    expect(changed.output).toContain("is not the pinned worker");
    const missing = check(release(), { served: {} });
    expect(missing.ok).toBe(false);
    expect(missing.output).toContain("the hosted site would not serve the pinned worker");
  });

  it("fails on an empty or missing build", () => {
    const result = check({});
    expect(result.ok).toBe(false);
    expect(result.output).toContain("build first");
  });
});
