// packages/obsidian-plugin/src/host/similarStore.ts
import type { SimilarStore } from "./similarFiles";

/**
 * Where the public edition keeps Similar's downloaded files (ticket 037): the Cache API of Obsidian's
 * window, not the plugin's folder. The folder is part of the vault's `.obsidian`, which people put in
 * git and in sync services, and about 27 MB of WASM does not belong there. The cache is the browser
 * storage the model library already keeps the model in, and it is the same for every vault.
 */
export const SIMILAR_CACHE = "semantra-similar-v1";

/** The model library's cache, and the model Similar uses: what "remove the downloads" also frees. */
export const MODEL_CACHE = "transformers-cache";
export const MODEL_ID = "Xenova/paraphrase-multilingual-MiniLM-L12-v2";

type Caches = Pick<CacheStorage, "open" | "delete">;

export const cacheStore = (caches: Caches = globalThis.caches): SimilarStore => {
  const open = () => caches.open(SIMILAR_CACHE);
  return {
    has: async (url) => (await (await open()).match(url)) !== undefined,
    get: async (url) => {
      const hit = await (await open()).match(url);
      return hit ? hit.arrayBuffer() : null;
    },
    put: async (url, bytes) => {
      await (await open()).put(url, new Response(bytes, { headers: { "content-type": "application/octet-stream" } }));
    },
    remove: async (url) => {
      await (await open()).delete(url);
    },
    prune: async (urls) => {
      const cache = await open();
      const kept = urls.map((url) => new URL(url).href);
      for (const request of await cache.keys()) if (!kept.includes(request.url)) await cache.delete(request);
    },
  };
};

/**
 * Forget the model's files in the model library's cache, and only those: other plugins that use the
 * same library keep their own models there. Returns how many entries went.
 */
export const forgetModel = async (caches: Pick<CacheStorage, "has" | "open"> = globalThis.caches): Promise<number> => {
  if (!(await caches.has(MODEL_CACHE))) return 0;
  const cache = await caches.open(MODEL_CACHE);
  let gone = 0;
  for (const request of await cache.keys()) {
    if (request.url.includes(MODEL_ID) && (await cache.delete(request))) gone += 1;
  }
  return gone;
};
