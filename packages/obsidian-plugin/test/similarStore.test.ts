 
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { cacheStore, forgetModel, MODEL_CACHE, MODEL_ID, SIMILAR_CACHE } from "../src/host/similarStore";

/** The Cache API, in memory: Requests are only their URL here. */
const fakeCaches = () => {
  const named = new Map<string, Map<string, Response>>();
  const cacheOf = (name: string) => {
    if (!named.has(name)) named.set(name, new Map());
    const entries = named.get(name)!;
    return {
      match: async (url: string) => entries.get(url),
      put: async (url: string, response: Response) => void entries.set(url, response),
      delete: async (key: string | { url: string }) => entries.delete(typeof key === "string" ? key : key.url),
      keys: async () => [...entries.keys()].map((url) => ({ url })),
    };
  };
  return {
    named,
    open: async (name: string) => cacheOf(name) as never,
    has: async (name: string) => named.has(name),
    delete: async (name: string) => named.delete(name),
  };
};

const bytesOf = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer as ArrayBuffer;
const URL_A = "https://cdn.example/npm/onnxruntime-web@1.0.0/dist/ort.wasm";

describe("the Cache API store (ticket 037)", () => {
  it("keeps a file by its address and gives the same bytes back", async () => {
    const store = cacheStore(fakeCaches());
    expect(await store.has(URL_A)).toBe(false);
    expect(await store.get(URL_A)).toBeNull();
    await store.put(URL_A, bytesOf("wasm"));
    expect(await store.has(URL_A)).toBe(true);
    expect(new TextDecoder().decode((await store.get(URL_A))!)).toBe("wasm");
    await store.remove(URL_A);
    expect(await store.has(URL_A)).toBe(false);
  });

  it("keeps its files in its own cache, never in the model library's", async () => {
    const caches = fakeCaches();
    await cacheStore(caches).put(URL_A, bytesOf("wasm"));
    expect([...caches.named.keys()]).toEqual([SIMILAR_CACHE]);
  });

  it("prunes every file whose address is not pinned any more", async () => {
    const store = cacheStore(fakeCaches());
    await store.put(URL_A, bytesOf("a"));
    await store.put("https://site.example/similar/old.js", bytesOf("old"));
    await store.prune([URL_A]);
    expect(await store.has(URL_A)).toBe(true);
    expect(await store.has("https://site.example/similar/old.js")).toBe(false);
  });
});

describe("forgetModel", () => {
  it("removes the model's files from the library's cache, and only those", async () => {
    const caches = fakeCaches();
    const cache = await caches.open(MODEL_CACHE);
    await cache.put(`https://huggingface.co/${MODEL_ID}/resolve/main/onnx/model_quantized.onnx`, new Response("w"));
    await cache.put(`https://huggingface.co/${MODEL_ID}/resolve/main/tokenizer.json`, new Response("t"));
    await cache.put("https://huggingface.co/Xenova/another-model/resolve/main/model.onnx", new Response("other plugin's"));
    expect(await forgetModel(caches)).toBe(2);
    expect((await cache.keys()).map((request: { url: string }) => request.url)).toEqual(["https://huggingface.co/Xenova/another-model/resolve/main/model.onnx"]);
  });

  it("does nothing when the library has kept nothing", async () => {
    expect(await forgetModel(fakeCaches())).toBe(0);
  });

  it("names the model the app embeds with", () => {
    // The model is the vector index's recipe (core), which the vault embedding pass reads.
    const recipe = readFileSync(
      fileURLToPath(new URL("../../core/src/graph/vault/embedding/recipe.ts", import.meta.url)),
      "utf8",
    );
    expect(recipe).toContain(`model: "${MODEL_ID}"`);
  });
});
