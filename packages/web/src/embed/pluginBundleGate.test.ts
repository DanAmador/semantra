import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { HOST_EMBED_FILES } from "@/entities/query/lib/importedConnector/hostEmbed";

/** `scripts/checkPluginBundle.mjs` on a folder of made-up output (ticket 022's gate). */
const web = fileURLToPath(new URL("../..", import.meta.url));
const folders: string[] = [];
const gate = (files: Record<string, string>, args: string[] = []) => {
  const dir = mkdtempSync(join(tmpdir(), "semantra-gate-"));
  folders.push(dir);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  const run = spawnSync(process.execPath, ["scripts/checkPluginBundle.mjs", dir, ...args], { cwd: web, encoding: "utf8" });
  return { ok: run.status === 0, output: `${run.stdout}${run.stderr}` };
};

// The app names the Worker it asks its host for (`HOST_EMBED_FILES`): a build with Similar on does.
const APP = `var f="${HOST_EMBED_FILES.script}";export{a as mountSemantra};`;
const CSS = ".semantra-root:not(#\\#) .a{color:red}";
const WORKER = 'var o="onnxruntime";fetch("https://huggingface.co/");';

describe("checkPluginBundle (ticket 022)", () => {
  afterEach(() => {
    for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("passes the app with Similar's Worker and WASM beside it", () => {
    const result = gate({
      "semantra-app.js": APP,
      "semantra-app.css": CSS,
      [HOST_EMBED_FILES.script]: WORKER,
      [HOST_EMBED_FILES.wasm]: "\0asm",
    });
    expect(result.output).toContain("Plugin app bundle OK");
    expect(result.output).toContain(`Similar: ${HOST_EMBED_FILES.script}`);
    expect(result.ok).toBe(true);
  });

  it("fails when the app itself carries onnxruntime or the model host", () => {
    for (const leak of ["onnxruntime", "huggingface.co"]) {
      const result = gate({
        "semantra-app.js": `${APP}var x="${leak}";`,
        "semantra-app.css": CSS,
        [HOST_EMBED_FILES.script]: WORKER,
        [HOST_EMBED_FILES.wasm]: "\0asm",
      });
      expect(result.ok).toBe(false);
      expect(result.output).toContain(`the app carries ${leak}`);
    }
  });

  it("fails when the Worker ships without its WASM, or does not carry the library", () => {
    const alone = gate({ "semantra-app.js": APP, "semantra-app.css": CSS, [HOST_EMBED_FILES.script]: WORKER });
    expect(alone.ok).toBe(false);
    expect(alone.output).toContain("ship together");
    const empty = gate({
      "semantra-app.js": APP,
      "semantra-app.css": CSS,
      [HOST_EMBED_FILES.script]: "self.onmessage=()=>{};",
      [HOST_EMBED_FILES.wasm]: "\0asm",
    });
    expect(empty.ok).toBe(false);
    expect(empty.output).toContain("does not carry onnxruntime");
  });

  it("fails on a Worker with a static import, which a Blob URL cannot resolve", () => {
    const result = gate({
      "semantra-app.js": APP,
      "semantra-app.css": CSS,
      [HOST_EMBED_FILES.script]: `import{x}from"./chunk.js";${WORKER}`,
      [HOST_EMBED_FILES.wasm]: "\0asm",
    });
    expect(result.ok).toBe(false);
    expect(result.output).toContain("has a static import");
  });

  it("fails on any other file in the folder", () => {
    const result = gate({ "semantra-app.js": APP, "semantra-app.css": CSS, "embed.worker-abc.js": WORKER });
    expect(result.ok).toBe(false);
  });
});

describe("checkPluginBundle --public (ticket 037)", () => {
  afterEach(() => {
    for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("passes the public app with no Worker and no WASM beside it, and says Similar is fetched", () => {
    const result = gate({ "semantra-app.js": APP, "semantra-app.css": CSS }, ["--public"]);
    expect(result.output).toContain("Similar: the plugin bundles the pinned Worker, the WASM is fetched at runtime");
    expect(result.ok).toBe(true);
  });

  it("refuses a Worker or a WASM bundled beside the public app", () => {
    const cases: Record<string, string>[] = [{ [HOST_EMBED_FILES.script]: WORKER, [HOST_EMBED_FILES.wasm]: "\0asm" }, { [HOST_EMBED_FILES.wasm]: "\0asm" }];
    for (const bundled of cases) {
      const result = gate({ "semantra-app.js": APP, "semantra-app.css": CSS, ...bundled }, ["--public"]);
      expect(result.ok).toBe(false);
      expect(result.output).toContain("the public edition's app has Similar's files beside it");
    }
  });

  it("still refuses the model's library and its host inside the public app", () => {
    for (const leak of ["onnxruntime", "@huggingface/transformers", "huggingface.co"]) {
      const result = gate({ "semantra-app.js": `${APP}var x="${leak}";`, "semantra-app.css": CSS }, ["--public"]);
      expect(result.ok).toBe(false);
      expect(result.output).toContain(`the app carries ${leak}`);
    }
  });

  it("fails an app that never asks for the Worker: Similar would be off without a word", () => {
    const result = gate({ "semantra-app.js": "export{a as mountSemantra};", "semantra-app.css": CSS }, ["--public"]);
    expect(result.ok).toBe(false);
    expect(result.output).toContain("Similar is off in this build");
  });
});

// Made-up values in the shapes the real ones take: no real project, key or token is written here.
describe("checkPluginBundle --public is local only (ticket 292)", () => {
  afterEach(() => {
    for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it.each([
    ["a Supabase address", 'var u="https://abcdefghijklmnop.supabase.co";', "a Supabase project address"],
    ["a publishable key", 'var k="sb_publishable_madeUpKeyForTheTest";', "a Supabase publishable key"],
    ["an anon key's token shape", 'var k="eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.c2ln";', "a signed token"],
    ["sign-in code", "class GoTrueClient{signInWithOAuth(){}exchangeCodeForSession(){}}", "Supabase's sign-in code"],
    ["sign-in wording", 'var l="Sign in to Semantra";', "sign-in wording"],
    ["Share wording", 'var l="Share link";', "Share wording"],
  ])("fails a public app that carries %s", (_what, leak, says) => {
    const result = gate({ "semantra-app.js": `${APP}${leak}`, "semantra-app.css": CSS }, ["--public"]);
    expect(result.ok).toBe(false);
    expect(result.output).toContain(`local only, yet carries ${says}`);
  });

  it("lets the local edition keep them: only --public is local only", () => {
    const result = gate({
      "semantra-app.js": `${APP}var u="https://abcdefghijklmnop.supabase.co",l="Sign in";`,
      "semantra-app.css": CSS,
      [HOST_EMBED_FILES.script]: WORKER,
      [HOST_EMBED_FILES.wasm]: "\0asm",
    });
    expect(result.output).not.toContain("local only");
    expect(result.ok).toBe(true);
  });
});
