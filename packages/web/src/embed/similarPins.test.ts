import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { HOST_EMBED_FILES } from "@/entities/query/lib/importedConnector/hostEmbed";

/** `similarFiles.json` (tickets 037, 294): Similar's two files in the public plugin, held to the code that asks for them. */
const web = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const pins = JSON.parse(readFileSync(web("similarFiles.json"), "utf8")) as Record<string, { url?: string; sha256: string; bytes: number }>;
const script = readFileSync(web("scripts/similarFiles.mjs"), "utf8");

describe("similarFiles.json", () => {
  it("pins exactly the two files the app asks its host for, by the names it asks with", () => {
    expect(Object.keys(pins).sort()).toEqual([HOST_EMBED_FILES.script, HOST_EMBED_FILES.wasm].sort());
    // The pin script spells the same names (it is plain JavaScript and cannot import them).
    expect(script).toContain(`const SCRIPT = "${HOST_EMBED_FILES.script}"`);
    expect(script).toContain(`const WASM = "${HOST_EMBED_FILES.wasm}"`);
  });

  it("gives each file a size and a SHA-256", () => {
    for (const pin of Object.values(pins)) {
      expect(pin.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(pin.bytes).toBeGreaterThan(0);
    }
  });

  it("gives the worker no address, since main.js carries it (ticket 294), and fetches the WASM from the npm package", () => {
    expect(pins[HOST_EMBED_FILES.script]).not.toHaveProperty("url");
    expect(pins[HOST_EMBED_FILES.wasm]!.url).toMatch(
      new RegExp(`^https://cdn\\.jsdelivr\\.net/npm/onnxruntime-web@[^/]+/dist/${HOST_EMBED_FILES.wasm.replaceAll(".", "\\.")}$`),
    );
  });

  it("has the pinned worker in public/similar/ under its hash, where the plugin build reads it", () => {
    const worker = pins[HOST_EMBED_FILES.script]!;
    const file = web(`public/similar/semantra-embed-worker.${worker.sha256.slice(0, 12)}.js`);
    expect(existsSync(file)).toBe(true);
    const bytes = readFileSync(file);
    expect(bytes.byteLength).toBe(worker.bytes);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(worker.sha256);
  });
});
