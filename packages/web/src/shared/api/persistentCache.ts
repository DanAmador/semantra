/**
 * Cross-session IndexedDB cache (L2) behind an in-memory L1 `Map`, one database
 * per store. Any IndexedDB failure degrades to a transparent no-op; this module
 * must never throw. SPARQL fetches are never cached here.
 */

import { createStore, get, set, del, getMany, setMany, delMany, keys, type UseStore } from "idb-keyval";

import { idbAvailable } from "./idbAvailable";

import { setTimeout } from "@/shared/lib/timers";

/**
 * Abandoned DB names, deleted once, best-effort: the v1 shared DB, and the unprefixed v2 per-store DBs
 * (Obsidian shares one IndexedDB space between plugins, so every name carries "semantra"). Not migrated: a cache.
 */
const LEGACY_DB_NAMES: readonly string[] = [
  "sg-cache-v1",
  "sg-cache-v2-embedding-scores",
  "sg-cache-v2-entity-vectors",
  "sg-cache-v2-wikidata-identity",
];

/** One database per store, versioned so a future shape change busts cleanly. */
const dbNameForStore = (store: CacheStoreName): string => `semantra-cache-v2-${store}`;

export type CacheStoreName = "embedding-scores" | "entity-vectors" | "wikidata-identity";

const CACHE_STORE_NAMES: readonly CacheStoreName[] = [
  "embedding-scores",
  "entity-vectors",
  "wikidata-identity",
];

/** TTL for `wikidata-identity` entries, passed to `putCached`'s `ttlMs` by callers. */
export const WIKIDATA_IDENTITY_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** On-disk shape: raw value plus an optional TTL stamp, so `getCached` stays store-agnostic. */
interface StoredEnvelope<T> { v: T; storedAt?: number; ttlMs?: number }

/** Per-store L1 cap; vector/score stores see far more distinct keys per session than identity. */
const L1_MAX_ENTRIES: Record<CacheStoreName, number> = {
  "embedding-scores": 5000,
  "entity-vectors": 5000,
  "wikidata-identity": 500,
};

/** Per-store idle-time trim cap for L2 (see `trimStore`), an order of magnitude above the L1 caps. */
const TRIM_MAX_ENTRIES: Record<CacheStoreName, number> = {
  "entity-vectors": 20_000,
  "embedding-scores": 50_000,
  "wikidata-identity": 10_000,
};

/** One synchronous Map per store, storing the same envelope as L2 so TTLs survive an L1 hit. */
const l1Maps: Record<CacheStoreName, Map<string, StoredEnvelope<unknown>>> = {
  "embedding-scores": new Map(),
  "entity-vectors": new Map(),
  "wikidata-identity": new Map(),
};

const l1Set = (storeName: CacheStoreName, key: string, envelope: StoredEnvelope<unknown>): void => {
  const map = l1Maps[storeName];
  // FIFO eviction: Maps preserve insertion order, so the oldest key is first.
  if (!map.has(key) && map.size >= L1_MAX_ENTRIES[storeName]) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, envelope);
};

/** `true` when `envelope` was written with a TTL and it has elapsed. */
const isExpired = (envelope: StoredEnvelope<unknown>): boolean => {
  if (envelope.ttlMs === undefined || envelope.storedAt === undefined) return false;
  return Date.now() - envelope.storedAt >= envelope.ttlMs;
};

/** L2 stores, created once at module load; `createStore` can throw in private-mode, so wrapped. */
let idbStores: Record<CacheStoreName, UseStore> | null = null;

/** Best-effort, fire-and-forget deletion of the abandoned unprefixed DBs. */
const deleteLegacyDatabase = (): void => {
  try {
    if (!idbAvailable()) return;
    for (const name of LEGACY_DB_NAMES) indexedDB.deleteDatabase(name);
  } catch {
    // Never throw, this is opportunistic housekeeping, not a correctness path.
  }
};

const initStoresOnce = (): Record<CacheStoreName, UseStore> | null => {
  if (idbStores) return idbStores;
  if (!idbAvailable()) return null;
  try {
    const stores = {} as Record<CacheStoreName, UseStore>;
    for (const name of CACHE_STORE_NAMES) {
      stores[name] = createStore(dbNameForStore(name), name);
    }
    idbStores = stores;

    // First successful init only: best-effort legacy cleanup + one idle trim per store.
    scheduleIdle(deleteLegacyDatabase);
    for (const name of CACHE_STORE_NAMES) {
      scheduleIdle(() => {
        void trimStore(name, TRIM_MAX_ENTRIES[name]);
      });
    }

    return idbStores;
  } catch {
    // Safari private mode (and similar) can throw synchronously here.
    return null;
  }
};

/**
 * Read `key` from `store`: L1 first, falling back to IDB and warming L1 on a hit.
 * Expired TTL entries are evicted rather than returned. Never throws; resolves `undefined` on any failure.
 */
export const getCached = async <T>(
  store: CacheStoreName,
  key: string
): Promise<T | undefined> => {
  const l1 = l1Maps[store];
  const l1Envelope = l1.get(key);
  if (l1Envelope !== undefined) {
    if (isExpired(l1Envelope)) {
      l1.delete(key);
      const stores = initStoresOnce();
      if (stores) void del(key, stores[store]).catch(() => undefined);
      return undefined;
    }
    return l1Envelope.v as T;
  }

  const stores = initStoresOnce();
  if (!stores) return undefined;

  try {
    const envelope = await get<StoredEnvelope<T>>(key, stores[store]);
    if (envelope === undefined) return undefined;

    if (isExpired(envelope)) {
      // Expired entries are deleted on read rather than left to rot.
      void del(key, stores[store]).catch(() => undefined);
      return undefined;
    }

    l1Set(store, key, envelope);
    return envelope.v;
  } catch {
    return undefined;
  }
};

/**
 * Batch read: one IDB `getMany` transaction for every key missing L1, instead of one
 * round-trip per key. Same envelope/TTL/L1-warm semantics as `getCached`; results are
 * returned in `keysToGet` order, `undefined` for any miss/expired/failure.
 */
export const getCachedMany = async <T>(
  store: CacheStoreName,
  keysToGet: string[]
): Promise<(T | undefined)[]> => {
  if (keysToGet.length === 0) return [];

  const l1 = l1Maps[store];
  const results: (T | undefined)[] = keysToGet.map(() => undefined);
  const missingIndices: number[] = [];
  const missingKeys: string[] = [];

  keysToGet.forEach((key, index) => {
    const envelope = l1.get(key);
    if (envelope === undefined) {
      missingIndices.push(index);
      missingKeys.push(key);
      return;
    }
    if (isExpired(envelope)) {
      l1.delete(key);
      missingIndices.push(index);
      missingKeys.push(key);
      return;
    }
    results[index] = envelope.v as T;
  });

  if (missingKeys.length === 0) return results;

  const stores = initStoresOnce();
  if (!stores) return results;

  try {
    const envelopes = await getMany<StoredEnvelope<T>>(missingKeys, stores[store]);
    const expiredKeys: string[] = [];

    envelopes.forEach((envelope, i) => {
      if (envelope === undefined) return;
      const key = missingKeys[i];
      if (isExpired(envelope)) {
        expiredKeys.push(key);
        return;
      }
      l1Set(store, key, envelope);
      results[missingIndices[i]] = envelope.v;
    });

    if (expiredKeys.length > 0) {
      void delMany(expiredKeys, stores[store]).catch(() => undefined);
    }

    return results;
  } catch {
    return results;
  }
};

/** `usage/quota > 0.8` guard, consulted before `entity-vectors` writes. Absent/throwing `estimate()` degrades to "not over quota". */
const isOverQuota = async (): Promise<boolean> => {
  if (typeof navigator === "undefined") return false;
  const storage = navigator.storage;
  if (!storage || typeof storage.estimate !== "function") return false;
  try {
    const { usage, quota } = await storage.estimate();
    if (typeof usage !== "number" || typeof quota !== "number" || quota <= 0) return false;
    return usage / quota > 0.8;
  } catch {
    return false;
  }
};

let quotaWarningLogged = false;

/** Logs the quota-exceeded no-op notice exactly once per module lifetime. */
const warnQuotaOnce = (): void => {
  if (quotaWarningLogged) return;
  quotaWarningLogged = true;
  console.warn(
    "persistentCache: storage quota is over 80% full — entity-vectors disk writes are paused until it frees up."
  );
};

/**
 * `true` when disk persistence should be skipped for an over-quota `entity-vectors`
 * write (other stores always return `false`). Gates the deferred disk write only,
 * never the synchronous L1 warm, so a same-tick `getCached` still hits L1.
 */
const shouldSkipEntityVectorPersist = async (store: CacheStoreName): Promise<boolean> => {
  if (store !== "entity-vectors") return false;
  if (!(await isOverQuota())) return false;
  warnQuotaOnce();
  return true;
};

/**
 * Write `value` for `key` into `store`. L1 is populated synchronously and unconditionally;
 * the IDB write is fire-and-forget, deferred to idle time, and never blocks or throws to
 * the caller. Over-quota `entity-vectors` writes skip the disk write only (L1 still warms).
 */
export const putCached = async <T>(
  store: CacheStoreName,
  key: string,
  value: T,
  ttlMs?: number
): Promise<void> => {
  const stores = initStoresOnce();
  if (!stores) return;

  const envelope: StoredEnvelope<T> =
    ttlMs !== undefined ? { v: value, storedAt: Date.now(), ttlMs } : { v: value };

  // Must land before the first `await` so a same-tick `getCached` sees it.
  l1Set(store, key, envelope);

  if (await shouldSkipEntityVectorPersist(store)) return;

  const write = (): void => {
    void set(key, envelope, stores[store]).catch(() => undefined);
  };

  scheduleIdle(write);
};

/** Batch write: one IDB `setMany` transaction for the whole batch. Same semantics as `putCached`. */
export const putCachedMany = async <T>(
  store: CacheStoreName,
  entries: [string, T][],
  ttlMs?: number
): Promise<void> => {
  if (entries.length === 0) return;

  const stores = initStoresOnce();
  if (!stores) return;

  const envelopes: [string, StoredEnvelope<T>][] = entries.map(([key, value]) => [
    key,
    ttlMs !== undefined ? { v: value, storedAt: Date.now(), ttlMs } : { v: value },
  ]);

  // Must land before the first `await`, same as `putCached`.
  for (const [key, envelope] of envelopes) {
    l1Set(store, key, envelope);
  }

  if (await shouldSkipEntityVectorPersist(store)) return;

  scheduleIdle(() => {
    void setMany(envelopes, stores[store]).catch(() => undefined);
  });
};

/**
 * Idle-time housekeeping: evict the oldest entries in `store` beyond `maxEntries`
 * (entries with no `storedAt` count as oldest). Never throws; a failed trim just
 * means the store keeps growing until the next successful one.
 */
export const trimStore = async (store: CacheStoreName, maxEntries: number): Promise<void> => {
  const stores = initStoresOnce();
  if (!stores) return;

  try {
    const allKeys = (await keys(stores[store]));
    if (allKeys.length <= maxEntries) return;

    const envelopes = await getMany<StoredEnvelope<unknown>>(allKeys, stores[store]);
    const ordered = allKeys
      .map((key, i) => ({ key, storedAt: envelopes[i]?.storedAt ?? -Infinity }))
      .sort((a, b) => a.storedAt - b.storedAt);

    const excessCount = ordered.length - maxEntries;
    const keysToDelete = ordered.slice(0, excessCount).map((entry) => entry.key);
    if (keysToDelete.length > 0) {
      await delMany(keysToDelete, stores[store]);
    }
  } catch {
    // Never throw, trimming is best-effort housekeeping, not a correctness path.
  }
};

/** `requestIdleCallback` when available, else `setTimeout(fn, 0)`. */
const scheduleIdle = (fn: () => void): void => {
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(fn);
  } else {
    setTimeout(fn, 0);
  }
};

/** Deterministic, dependency-free fallback hash for environments without `crypto.subtle`. */
const cheapStringHash = (text: string): string => {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (Math.imul(31, hash) + text.charCodeAt(i)) | 0;
  }
  return (hash >>> 0).toString(16);
};

const toHex = (buffer: ArrayBuffer): string =>
  Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

/** `sha1(text)` via `crypto.subtle` where available, else a deterministic fallback hash. */
const sha1 = async (text: string): Promise<string> => {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const bytes = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest("SHA-1", bytes);
    return toHex(digest);
  }
  return cheapStringHash(text);
};

/** Cache key for an embedding: `${model}:${sha1(text)}`. One helper, one place. */
export const embeddingCacheKey = async (model: string, text: string): Promise<string> =>
  `${model}:${await sha1(text)}`;
