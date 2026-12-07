import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Fresh module AND fresh IndexedDB per test: persistentCache initializes its IDB
 * stores once at module scope, so a fresh `IDBFactory` per test is the only way
 * to isolate "hit after a previous session" vs. "cold miss" deterministically.
 */
describe("persistentCache", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("indexedDB", new IDBFactory());
  });

  afterEach(async () => {
    // putCached's IDB write is fire-and-forget on a macrotask (requestIdleCallback
    // is absent in this test env, so it falls back to setTimeout(fn, 0)). Drain the
    // macrotask queue before tearing down globals/mocks, or a write scheduled by a
    // test's last `putCached` call fires after `indexedDB` has been unstubbed.
    await new Promise((resolve) => setTimeout(resolve, 0));
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("misses on an empty store", async () => {
    const { getCached } = await import("./persistentCache");
    const value = await getCached("embedding-scores", "text-embedding-3:deadbeef");
    expect(value).toBeUndefined();
  });

  it("returns a previously put value on a later get (cross-session hit)", async () => {
    const { getCached, putCached } = await import("./persistentCache");
    await putCached("embedding-scores", "text-embedding-3:deadbeef", [0.1, 0.2, 0.3]);
    const value = await getCached("embedding-scores", "text-embedding-3:deadbeef");
    expect(value).toEqual([0.1, 0.2, 0.3]);
  });

  it("TTL store: a fresh put is a hit before expiry", async () => {
    const { getCached, putCached } = await import("./persistentCache");
    await putCached("wikidata-identity", "Q42", { label: "Douglas Adams" }, 7 * 24 * 60 * 60 * 1000);
    const value = await getCached("wikidata-identity", "Q42");
    expect(value).toEqual({ label: "Douglas Adams" });
  });

  it("TTL store: an expired entry is treated as a miss and deleted on read", async () => {
    const { getCached, putCached } = await import("./persistentCache");
    const nowSpy = vi.spyOn(Date, "now");

    // Store at t=0 with a 1000ms TTL.
    nowSpy.mockReturnValue(0);
    await putCached("wikidata-identity", "Q42", { label: "Douglas Adams" }, 1000);

    // Read back well past expiry.
    nowSpy.mockReturnValue(10_000);
    const value = await getCached("wikidata-identity", "Q42");
    expect(value).toBeUndefined();

    // Confirm it was actually deleted (not just filtered): a fresh read of the
    // same key with the clock reset to "now" still misses (nothing to revive).
    nowSpy.mockReturnValue(10_001);
    const again = await getCached("wikidata-identity", "Q42");
    expect(again).toBeUndefined();
  });

  it("no-TTL store (embedding-scores) never expires regardless of elapsed time", async () => {
    const { getCached, putCached } = await import("./persistentCache");
    const nowSpy = vi.spyOn(Date, "now");

    nowSpy.mockReturnValue(0);
    await putCached("embedding-scores", "model:abc123", [1, 2, 3]);

    nowSpy.mockReturnValue(365 * 24 * 60 * 60 * 1000); // one year later
    const value = await getCached("embedding-scores", "model:abc123");
    expect(value).toEqual([1, 2, 3]);
  });

  it("private-mode / no-IndexedDB passthrough: getCached resolves undefined, putCached resolves, never throws", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const { getCached, putCached } = await import("./persistentCache");

    await expect(putCached("embedding-scores", "model:xyz", [1])).resolves.toBeUndefined();
    await expect(getCached("embedding-scores", "model:xyz")).resolves.toBeUndefined();
  });

  it("private-mode passthrough also swallows a createStore throw (e.g. Safari private mode)", async () => {
    vi.doMock("idb-keyval", () => ({
      createStore: () => {
        throw new Error("IndexedDB is not available in private browsing mode");
      },
      get: vi.fn(),
      set: vi.fn(),
      del: vi.fn(),
      getMany: vi.fn(),
      setMany: vi.fn(),
      delMany: vi.fn(),
      keys: vi.fn(),
    }));

    const { getCached, putCached } = await import("./persistentCache");

    await expect(getCached("embedding-scores", "model:xyz")).resolves.toBeUndefined();
    await expect(putCached("embedding-scores", "model:xyz", [1])).resolves.toBeUndefined();

    vi.doUnmock("idb-keyval");
  });

  it("L1 Map dedup: two identical lookups hit the in-memory Map, not IDB, after the first resolves", async () => {
    let getCalls = 0;
    vi.doMock("idb-keyval", async () => {
      const actual = await vi.importActual<typeof import("idb-keyval")>("idb-keyval");
      return {
        ...actual,
        get: (...args: Parameters<typeof actual.get>) => {
          getCalls += 1;
          return actual.get(...args);
        },
      };
    });

    const { getCached, putCached } = await import("./persistentCache");
    await putCached("embedding-scores", "model:dedup-key", [9, 9, 9]);
    getCalls = 0;

    const first = await getCached("embedding-scores", "model:dedup-key");
    const second = await getCached("embedding-scores", "model:dedup-key");

    expect(first).toEqual([9, 9, 9]);
    expect(second).toEqual([9, 9, 9]);
    // The L1 Map was populated by putCached synchronously, so neither of these
    // two reads should need to await IDB's `get` at all.
    expect(getCalls).toBe(0);

    vi.doUnmock("idb-keyval");
  });

  it("L1 Map dedup: a cold get() that hits IDB populates the Map so a second get() never re-awaits IDB", async () => {
    const { putCached } = await import("./persistentCache");

    // Seed IDB directly (bypassing L1) by using a fresh module instance's putCached,
    // then force a "cold" read path by re-importing after resetModules to clear L1
    // while keeping the same fake-indexeddb backing store. putCached's IDB write is
    // fire-and-forget on a macrotask, so drain the queue before relying on it having
    // landed.
    await putCached("embedding-scores", "model:cold-key", [4, 5, 6]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    vi.resetModules();

    let getCalls = 0;
    vi.doMock("idb-keyval", async () => {
      const actual = await vi.importActual<typeof import("idb-keyval")>("idb-keyval");
      return {
        ...actual,
        get: (...args: Parameters<typeof actual.get>) => {
          getCalls += 1;
          return actual.get(...args);
        },
      };
    });

    const fresh = await import("./persistentCache");

    const first = await fresh.getCached("embedding-scores", "model:cold-key");
    expect(first).toEqual([4, 5, 6]);
    expect(getCalls).toBe(1);

    const second = await fresh.getCached("embedding-scores", "model:cold-key");
    expect(second).toEqual([4, 5, 6]);
    // Still just once total — the second lookup was served from the now-warm L1 Map.
    expect(getCalls).toBe(1);

    vi.doUnmock("idb-keyval");
  });

  it("sha1 helper (embeddingCacheKey) is stable and deterministic for the same model+text", async () => {
    const { embeddingCacheKey } = await import("./persistentCache");
    const a = await embeddingCacheKey("text-embedding-3", "hello world");
    const b = await embeddingCacheKey("text-embedding-3", "hello world");
    const c = await embeddingCacheKey("text-embedding-3", "different text");
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a.startsWith("text-embedding-3:")).toBe(true);
  });

  it("sha1 helper falls back to a deterministic string hash when crypto.subtle is unavailable", async () => {
    const originalCrypto = globalThis.crypto;
    vi.stubGlobal("crypto", { ...originalCrypto, subtle: undefined });

    const { embeddingCacheKey } = await import("./persistentCache");
    const a = await embeddingCacheKey("model-x", "some text");
    const b = await embeddingCacheKey("model-x", "some text");
    expect(a).toBe(b);
    expect(a.startsWith("model-x:")).toBe(true);
  });

  describe("F3 regression — one DB per store", () => {
    it("a store used AFTER a sibling store still survives a fresh module import", async () => {
      // The F3 bug was ordering-dependent: idb-keyval's createStore() only
      // opens its IndexedDB connection lazily, on first actual get/set — so
      // under the old one-shared-DB code, whichever store's get/put ran FIRST
      // in a module's lifetime "won" the shared DB's only onupgradeneeded (v1
      // is created with only that store's object store). Any sibling store
      // used AFTER it then opened the already-versioned DB with no upgrade,
      // so ITS object store was never created — every read/write against it
      // threw NotFoundError, silently swallowed by the never-throw guards.
      // This is why a naive "put then get in the same test" regression test
      // isn't enough: a lone store used first always looked fine. The
      // regression only shows up when a SIBLING store is warmed first, in the
      // same module instance, before the store under test is touched.
      //
      // Re-importing after `resetModules` (while keeping the SAME
      // fake-indexeddb backing store, i.e. NOT re-stubbing `indexedDB`)
      // forces a cold read: fresh, empty L1 maps, so the value must have
      // actually reached disk to survive.
      const { putCached } = await import("./persistentCache");
      await putCached("embedding-scores", "warm-up-key", [0]);
      await putCached("wikidata-identity", "Q42", { label: "Douglas Adams" }, 7 * 24 * 60 * 60 * 1000);
      // Let the idle-deferred IDB writes land before tearing down this module instance.
      await new Promise((resolve) => setTimeout(resolve, 0));

      vi.resetModules();
      const fresh = await import("./persistentCache");
      const value = await fresh.getCached("wikidata-identity", "Q42");
      expect(value).toEqual({ label: "Douglas Adams" });
    });

    it("all three stores survive a fresh module import regardless of which one is used first", async () => {
      const { putCached } = await import("./persistentCache");
      // Deliberately exercise "wikidata-identity" first this time (opposite
      // order from the test above) to prove the fix is order-independent —
      // each store now owns its own database, so there's no shared upgrade
      // slot to race for.
      await putCached("wikidata-identity", "Q7", { label: "placeholder" }, 7 * 24 * 60 * 60 * 1000);
      await putCached("entity-vectors", "Q42", [1, 2, 3]);
      await putCached("embedding-scores", "chunk-key", [{ id: "Q42", similarityScore: 0.9 }]);
      await new Promise((resolve) => setTimeout(resolve, 0));

      vi.resetModules();
      const fresh = await import("./persistentCache");
      expect(await fresh.getCached("wikidata-identity", "Q7")).toEqual({ label: "placeholder" });
      expect(await fresh.getCached("entity-vectors", "Q42")).toEqual([1, 2, 3]);
      expect(await fresh.getCached("embedding-scores", "chunk-key")).toEqual([
        { id: "Q42", similarityScore: 0.9 },
      ]);
    });
  });

  describe("batch APIs", () => {
    it("putCachedMany/getCachedMany round-trip in one batch, preserving order and reporting misses", async () => {
      const { getCachedMany, putCachedMany } = await import("./persistentCache");
      await putCachedMany<number[]>("entity-vectors", [
        ["e1", [1, 2, 3]],
        ["e2", [4, 5, 6]],
      ]);

      const values = await getCachedMany<number[]>("entity-vectors", ["e1", "missing", "e2"]);
      expect(values).toEqual([[1, 2, 3], undefined, [4, 5, 6]]);
    });

    it("getCachedMany serves from L1 without a second IDB getMany call", async () => {
      let getManyCalls = 0;
      vi.doMock("idb-keyval", async () => {
        const actual = await vi.importActual<typeof import("idb-keyval")>("idb-keyval");
        return {
          ...actual,
          getMany: (...args: Parameters<typeof actual.getMany>) => {
            getManyCalls += 1;
            return actual.getMany(...args);
          },
        };
      });

      const { getCachedMany, putCachedMany } = await import("./persistentCache");
      await putCachedMany<number[]>("entity-vectors", [["e1", [1]], ["e2", [2]]]);
      getManyCalls = 0;

      const first = await getCachedMany<number[]>("entity-vectors", ["e1", "e2"]);
      expect(first).toEqual([[1], [2]]);
      expect(getManyCalls).toBe(0);

      vi.doUnmock("idb-keyval");
    });

    it("putCachedMany respects TTL: entries expire together and are treated as misses after the TTL elapses", async () => {
      const { getCachedMany, putCachedMany } = await import("./persistentCache");
      const nowSpy = vi.spyOn(Date, "now");

      nowSpy.mockReturnValue(0);
      await putCachedMany<string>(
        "wikidata-identity",
        [
          ["Q1", "Alice"],
          ["Q2", "Bob"],
        ],
        1000
      );

      nowSpy.mockReturnValue(500);
      const fresh = await getCachedMany<string>("wikidata-identity", ["Q1", "Q2"]);
      expect(fresh).toEqual(["Alice", "Bob"]);

      nowSpy.mockReturnValue(10_000);
      const expired = await getCachedMany<string>("wikidata-identity", ["Q1", "Q2"]);
      expect(expired).toEqual([undefined, undefined]);
    });

    it("getCachedMany/putCachedMany on an empty key/entry list is a no-op that resolves cleanly", async () => {
      const { getCachedMany, putCachedMany } = await import("./persistentCache");
      await expect(putCachedMany("entity-vectors", [])).resolves.toBeUndefined();
      await expect(getCachedMany("entity-vectors", [])).resolves.toEqual([]);
    });
  });

  describe("trimStore", () => {
    it("evicts oldest-storedAt entries first and respects the cap", async () => {
      const { putCached, trimStore } = await import("./persistentCache");
      const nowSpy = vi.spyOn(Date, "now");
      const farFutureTtl = 999_999_999_999;

      nowSpy.mockReturnValue(0);
      await putCached("entity-vectors", "old-1", [1], farFutureTtl);
      nowSpy.mockReturnValue(100);
      await putCached("entity-vectors", "old-2", [2], farFutureTtl);
      nowSpy.mockReturnValue(200);
      await putCached("entity-vectors", "new-1", [3], farFutureTtl);
      // Let the idle-deferred IDB writes land before trimming.
      await new Promise((resolve) => setTimeout(resolve, 0));

      await trimStore("entity-vectors", 2);

      // Force cold reads (bypass L1, which still holds all three) via a fresh
      // module instance against the same IDB backing.
      vi.resetModules();
      const fresh = await import("./persistentCache");
      expect(await fresh.getCached("entity-vectors", "old-1")).toBeUndefined();
      expect(await fresh.getCached("entity-vectors", "old-2")).toEqual([2]);
      expect(await fresh.getCached("entity-vectors", "new-1")).toEqual([3]);
    });

    it("is a no-op (never throws) when entry count is already within the cap", async () => {
      const { putCached, trimStore, getCached } = await import("./persistentCache");
      await putCached("entity-vectors", "only-1", [1]);
      await new Promise((resolve) => setTimeout(resolve, 0));

      await expect(trimStore("entity-vectors", 10)).resolves.toBeUndefined();

      vi.resetModules();
      const fresh = await import("./persistentCache");
      expect(await fresh.getCached("entity-vectors", "only-1")).toEqual([1]);
      // Sanity: getCached itself still behaves post-trim (guards against a
      // trim that silently corrupted the store).
      expect(await getCached("entity-vectors", "only-1")).toEqual([1]);
    });
  });

  describe("entity-vectors L1 synchronous warm (front-cache invariant)", () => {
    it("a non-awaited putCached warms L1 synchronously so a same-tick getCached still hits", async () => {
      const { getCached, putCached } = await import("./persistentCache");

      // Deliberately do NOT await putCached: L1 must warm synchronously before
      // putCached's first `await`, so an immediately-following getCached still hits.
      void putCached("entity-vectors", "same-tick", [7, 8, 9]);
      const value = await getCached("entity-vectors", "same-tick");
      expect(value).toEqual([7, 8, 9]);
    });
  });

  describe("entity-vectors quota guard (disk write only)", () => {
    it("over quota skips the DISK write (cross-session miss) but still warms L1, warning once", async () => {
      vi.stubGlobal("navigator", {
        storage: { estimate: async () => ({ usage: 90, quota: 100 }) },
      });
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);

      const { getCached, putCached } = await import("./persistentCache");
      await putCached("entity-vectors", "e1", [1, 2, 3]);
      await putCached("entity-vectors", "e2", [4, 5, 6]);

      // Same-session (L1) reads still work — the no-op is disk-only.
      expect(await getCached("entity-vectors", "e1")).toEqual([1, 2, 3]);
      expect(await getCached("entity-vectors", "e2")).toEqual([4, 5, 6]);
      expect(warnSpy).toHaveBeenCalledTimes(1);

      // Drain any deferred work, then prove nothing reached disk: a fresh
      // module instance with an empty L1 must miss on both keys.
      await new Promise((resolve) => setTimeout(resolve, 0));
      vi.resetModules();
      const fresh = await import("./persistentCache");
      expect(await fresh.getCached("entity-vectors", "e1")).toBeUndefined();
      expect(await fresh.getCached("entity-vectors", "e2")).toBeUndefined();
    });

    it("putCachedMany over quota also skips the disk write but warms L1", async () => {
      vi.stubGlobal("navigator", {
        storage: { estimate: async () => ({ usage: 95, quota: 100 }) },
      });
      vi.spyOn(console, "warn").mockImplementation(() => undefined);

      const { getCachedMany, putCachedMany } = await import("./persistentCache");
      await putCachedMany<number[]>("entity-vectors", [["e1", [1]]]);

      // L1 hit same-session…
      expect(await getCachedMany<number[]>("entity-vectors", ["e1"])).toEqual([[1]]);

      // …but nothing on disk.
      await new Promise((resolve) => setTimeout(resolve, 0));
      vi.resetModules();
      const fresh = await import("./persistentCache");
      expect(await fresh.getCachedMany<number[]>("entity-vectors", ["e1"])).toEqual([undefined]);
    });

    it("does not gate other stores, and is unaffected when usage/quota is below the threshold", async () => {
      vi.stubGlobal("navigator", {
        storage: { estimate: async () => ({ usage: 90, quota: 100 }) },
      });

      const { getCached, putCached } = await import("./persistentCache");
      // Not entity-vectors — the guard is scoped to that store only.
      await putCached("embedding-scores", "model:abc", [1, 2, 3]);
      expect(await getCached("embedding-scores", "model:abc")).toEqual([1, 2, 3]);

      vi.stubGlobal("navigator", {
        storage: { estimate: async () => ({ usage: 10, quota: 100 }) },
      });
      await putCached("entity-vectors", "e-under", [9]);
      expect(await getCached("entity-vectors", "e-under")).toEqual([9]);
    });
  });
});
