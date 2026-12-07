/**
 * Three-tier sidecar store for per-entity embedding vectors, kept out of brain
 * attributes since they're large and unrelated to graph structure: T0 in-memory
 * (FIFO-capped), T1 local IDB (`persistentCache`), T2 `supabaseVectorTier` (shared, opt-in).
 */

import { supabaseVectorTier } from "./supabaseVectorTier";

import { getCachedMany, putCachedMany } from "@/shared/api/persistentCache";
import { isSupabaseConfigured } from "@/shared/api/supabaseClient";

/**
 * Seam for a vector-backed tier consulted between the in-memory cache and the
 * network; `persistentCache`'s IDB store and `supabaseVectorTier` are today's implementations.
 */
export interface VectorTier {
  getMany(keys: string[]): Promise<(Float32Array | undefined)[]>;
  putMany(entries: [string, Float32Array][]): Promise<void>;
}

/** `persistentCache`'s `"entity-vectors"` IDB store, wrapped as a `VectorTier`. */
const persistentCacheVectorTier: VectorTier = {
  getMany: (keys) => getCachedMany<Float32Array>("entity-vectors", keys),
  putMany: (entries) => putCachedMany<Float32Array>("entity-vectors", entries),
};

const T0_MAX_ENTRIES = 5000;

/** T0: synchronous in-memory Map, FIFO-capped. Module-scope, init once. */
let t0 = new Map<string, Float32Array>();

const t0Set = (key: string, vec: Float32Array): void => {
  if (!t0.has(key) && t0.size >= T0_MAX_ENTRIES) {
    const oldestKey = t0.keys().next().value;
    if (oldestKey !== undefined) t0.delete(oldestKey);
  }
  t0.set(key, vec);
};

/** Cache key for an entity vector: `${model}|${lang}|${entityId}`. */
export const vectorKey = (model: string, lang: string, entityId: string): string =>
  `${model}|${lang}|${entityId}`;

/**
 * Reads `keys` T0-first, then T1, then T2 (Supabase, only when configured) for
 * whatever's still missing. Hits warm back into faster tiers (T2 hits also into T1,
 * fire-and-forget). Only found keys appear in the result; callers check `.has(key)`.
 */
export const getVectors = async (keys: string[]): Promise<Map<string, Float32Array>> => {
  const found = new Map<string, Float32Array>();
  const missing: string[] = [];

  for (const key of keys) {
    const vec = t0.get(key);
    if (vec !== undefined) {
      found.set(key, vec);
    } else {
      missing.push(key);
    }
  }

  if (missing.length === 0) return found;

  const t1Results = await persistentCacheVectorTier.getMany(missing);
  const stillMissing: string[] = [];
  t1Results.forEach((vec, i) => {
    const key = missing[i];
    if (vec === undefined) {
      stillMissing.push(key);
      return;
    }
    t0Set(key, vec);
    found.set(key, vec);
  });

  if (stillMissing.length > 0 && isSupabaseConfigured()) {
    const t2Results = await supabaseVectorTier.getMany(stillMissing);
    const writeBack: [string, Float32Array][] = [];
    t2Results.forEach((vec, i) => {
      if (vec === undefined) return;
      const key = stillMissing[i];
      t0Set(key, vec);
      found.set(key, vec);
      writeBack.push([key, vec]);
    });
    // Warm the local IDB tier so a future session serves these locally (fire-and-forget).
    if (writeBack.length > 0) void persistentCacheVectorTier.putMany(writeBack);
  }

  return found;
};

/**
 * Writes `entries` to T0, T1, and (when configured) T2, coercing to `Float32Array`
 * once at this boundary since `cosine.ts` assumes it throughout. T0 is synchronous;
 * T1/T2 writes are fire-and-forget so durability never blocks the caller.
 */
export const putVectors = async (
  entries: [string, number[] | Float32Array][]
): Promise<void> => {
  if (entries.length === 0) return;

  const coerced: [string, Float32Array][] = entries.map(([key, vec]) => [
    key,
    vec instanceof Float32Array ? vec : new Float32Array(vec),
  ]);

  for (const [key, vec] of coerced) {
    t0Set(key, vec);
  }

  // Fire-and-forget: T1 durability is best-effort and must not block the caller.
  void persistentCacheVectorTier.putMany(coerced);
  if (isSupabaseConfigured()) void supabaseVectorTier.putMany(coerced);
};

/** Resets T0 (module-level in-memory Map). For tests only. */
export const clearVectorMemory = (): void => {
  t0 = new Map<string, Float32Array>();
};
