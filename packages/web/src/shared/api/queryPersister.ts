/**
 * Cross-session IndexedDB persistence for the TanStack Query cache itself (the
 * complement to `persistentCache.ts`), so an allow-listed query can rehydrate
 * straight into `success` on boot with no re-fetch flash.
 */

import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";
import type { Query } from "@tanstack/react-query";
import type { AsyncStorage, Persister } from "@tanstack/react-query-persist-client";
import { createStore, get, set, del, type UseStore } from "idb-keyval";

import { idbAvailable } from "./idbAvailable";

/** 7 days, aligned with `WIKIDATA_IDENTITY_TTL_MS`; `queryClient.ts` derives its `gcTime` from this. */
export const PERSIST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Bump to invalidate every previously persisted cache in one shot on a shape change. */
export const PERSIST_BUSTER = "sg-query-cache-v3";

/** Dedicated store, versioned so a future persisted-shape change can bust cleanly. */
const DB_NAME = "semantra-query-cache-v1";
/** The unprefixed name it had before; deleted once, best-effort (Obsidian's IndexedDB space is shared). */
const LEGACY_DB_NAME = "sg-query-cache-v1";
const STORE_NAME = "keyval";

/**
 * Creates a fresh `AsyncStorage` instance, memoizing its `idb-keyval` store
 * per-instance. Any IndexedDB failure degrades every method to a no-op instead of throwing.
 */
export const createIdbAsyncStorage = (): AsyncStorage<string> => {
  let store: UseStore | null = null;
  let unavailable = false;

  const resolveStore = (): UseStore | null => {
    if (unavailable) return null;
    if (store) return store;
    if (!idbAvailable()) {
      unavailable = true;
      return null;
    }
    try {
      store = createStore(DB_NAME, STORE_NAME);
      try {
        globalThis.indexedDB.deleteDatabase(LEGACY_DB_NAME);
      } catch {
        // housekeeping only
      }
      return store;
    } catch {
      // Safari private mode (and similar) can throw synchronously here.
      unavailable = true;
      return null;
    }
  };

  return {
    getItem: async (key: string): Promise<string | null> => {
      const s = resolveStore();
      if (!s) return null;
      try {
        const value = await get<string>(key, s);
        return value ?? null;
      } catch {
        return null;
      }
    },
    setItem: async (key: string, value: string): Promise<void> => {
      const s = resolveStore();
      if (!s) return;
      try {
        await set(key, value, s);
      } catch {
        // never throw, degrade to a no-op instead
      }
    },
    removeItem: async (key: string): Promise<void> => {
      const s = resolveStore();
      if (!s) return;
      try {
        await del(key, s);
      } catch {
        // never throw, degrade to a no-op instead
      }
    },
  };
};

/**
 * Query-key heads allowed to persist across sessions, matched by string head
 * (not the `queryKeys.ts` factories) so the allowlist stays flat and auditable.
 * Default-deny: SPARQL/WDQS-backed kinds (`expand`, `instance-labels`) and any
 * head not explicitly handled below are never persisted.
 */
export const shouldDehydrateQuery = (query: Query): boolean => {
  if (query.state.status !== "success") return false;

  const [head, second, third, fourth] = query.queryKey;

  // Only the "embeddings" sub-key persists; other "source" sub-keys stay memory-only.
  if (head === "source" && third === "embeddings") return true;

  // Structural results for the two WDQS-backed kinds that get to persist
  // (path/expand), so a reload restores them without re-running BFS.
  if (head === "source" && third === "graph-query" && fourth === "structural") {
    const source = query.queryKey[query.queryKey.length - 1];
    return source === "wikidata:path" || source === "wikidata:expand";
  }

  if (head === "wikidata") {
    // expand/instance-labels hit WDQS and must re-run fresh every session.
    if (second === "expand" || second === "instance-labels") return false;

    return second === "labels" || second === "search" || second === "summary" || second === "meta";
  }

  return false;
};

/**
 * The IDB-backed async-storage persister used by `PersistQueryClientProvider`
 * in `main.tsx`; a single module-level instance constructed once at import time.
 */
export const queryPersister: Persister = createAsyncStoragePersister({
  storage: createIdbAsyncStorage(),
});
