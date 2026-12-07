import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { EMBED_RECIPE } from "@semantra/core";
import { describe, expect, it } from "vitest";

import { EMBED_THREADS } from "./embedRuntime";

/**
 * The vector index's recipe (core `EMBED_RECIPE`) names the runtime that made a vector. When any of those
 * versions moves, vectors written under the old id are no longer what this build would write, so the id
 * must change (and with it the file, `vectors-<id>.json`). These tests fail the moment an installed
 * version, the WASM the public edition pins, or the thread count disagrees with the recipe: update
 * `runtime` in `packages/core/src/graph/vault/embedding/recipe.ts` and the golden id in core's recipe test.
 */

const packages = fileURLToPath(new URL("../../../../../../", import.meta.url));
const json = (path: string) => JSON.parse(readFileSync(path, "utf8")) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
const WASM = "ort-wasm-simd-threaded.asyncify.wasm";
/** The command line's package: in the private repo, and in the public one only if the command line goes public. */
const hasCli = existsSync(join(packages, "cli", "package.json"));

/** The packages the model library resolves, found the way `scripts/similarFiles.mjs` finds onnxruntime-web: beside it. */
const installed = (() => {
  const library = createRequire(join(packages, "web", "package.json")).resolve("@huggingface/transformers");
  const nodeModules = library.slice(0, library.lastIndexOf(join("@huggingface", "transformers")));
  const version = (...parts: string[]) => json(join(nodeModules, ...parts, "package.json")) as unknown as { version: string };
  return {
    transformers: version("@huggingface", "transformers").version,
    tokenizers: version("@huggingface", "tokenizers").version,
    onnxruntimeWeb: version("onnxruntime-web").version,
    wasm: readFileSync(join(nodeModules, "onnxruntime-web", "dist", WASM)),
  };
})();

const parts = /^transformers\.js@(?<transformers>\S+?)\+tokenizers@(?<tokenizers>\S+?)\+onnxruntime-web@(?<onnx>\S+?)\/asyncify-wasm@(?<wasm>[0-9a-f]{12})\/(?<threads>\d+)-thread$/.exec(EMBED_RECIPE.runtime)?.groups;

describe("the recipe's runtime", () => {
  it("is written in the shape the guard reads", () => {
    expect(parts).toBeDefined();
  });

  it.skipIf(!hasCli)("names the transformers.js that web and the CLI both pin exactly", () => {
    const web = json(join(packages, "web", "package.json")).dependencies?.["@huggingface/transformers"];
    expect(web).toBe(parts!.transformers);
    expect(installed.transformers).toBe(parts!.transformers);
    expect(json(join(packages, "cli", "package.json")).devDependencies?.["@huggingface/transformers"]).toBe(parts!.transformers);
  });

  it.skipIf(!hasCli)("names the onnxruntime-web the CLI pins exactly and transformers.js installs", () => {
    expect(installed.onnxruntimeWeb).toBe(parts!.onnx);
    expect(json(join(packages, "cli", "package.json")).devDependencies?.["onnxruntime-web"]).toBe(parts!.onnx);
  });

  it.skipIf(!hasCli)("keeps both out of the CLI's dependencies: the bundle carries them, and a dependency would install onnxruntime-node and sharp", () => {
    const cli = json(join(packages, "cli", "package.json"));
    expect(Object.keys(cli.dependencies ?? {})).toEqual([]);
  });

  it("names the tokenizers the lockfile installs", () => {
    expect(installed.tokenizers).toBe(parts!.tokenizers);
  });

  it("names the asyncify WASM that is installed and that the public edition pins", () => {
    expect(createHash("sha256").update(installed.wasm).digest("hex").slice(0, 12)).toBe(parts!.wasm);
    const pins = JSON.parse(readFileSync(join(packages, "web", "similarFiles.json"), "utf8")) as Record<string, { sha256: string }>;
    expect(pins[WASM]!.sha256.slice(0, 12)).toBe(parts!.wasm);
  });

  it("runs the thread count the runtime is configured with", () => {
    expect(Number(parts!.threads)).toBe(EMBED_THREADS);
  });
});

describe("the app bundle", () => {
  // `check:plugin-app` refuses onnxruntime's name in the app, and the recipe's `runtime` string has it. A bundler keeps
  // every property of an object it keeps, so app code reads core's `EMBED_MODEL` and never `EMBED_RECIPE`.
  it("names the model through EMBED_MODEL, never EMBED_RECIPE, in the app's own sources", () => {
    const src = join(packages, "web", "src");
    for (const file of [
      "features/obsidian-connector/vaultEmbedding.ts",
      "features/host-vault/hostVaultMeaning.ts",
      "features/host-vault/hostVaultSync.ts",
      "entities/query/lib/importedConnector/meaning.ts",
    ]) {
      const code = readFileSync(join(src, file), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      expect(code, file).not.toContain("EMBED_RECIPE");
      expect(code, file).not.toContain("emptyVectorIndex");
    }
  });
});
