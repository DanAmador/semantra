import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dot, topKSimilar } from "./cosine";

/**
 * `persistentCache` initializes its IDB connections once at module scope, so a fresh module
 * registry AND a fresh `indexedDB` are needed every test for a deterministic cold/warm split.
 */
describe("cosine", () => {
  describe("dot", () => {
    it("computes the dot product of two vectors", () => {
      expect(dot(new Float32Array([1, 0, 0]), new Float32Array([1, 0, 0]))).toBeCloseTo(1);
      expect(dot(new Float32Array([1, 0, 0]), new Float32Array([0, 1, 0]))).toBeCloseTo(0);
      expect(dot(new Float32Array([1, 2, 3]), new Float32Array([4, 5, 6]))).toBeCloseTo(32);
    });

    it("throws on length mismatch", () => {
      expect(() => dot(new Float32Array([1, 2]), new Float32Array([1, 2, 3]))).toThrow();
    });
  });

  describe("topKSimilar", () => {
    // Hand-computed: anchor = [1, 0], candidates scored by dot product
    // against it (each candidate is already unit-norm-ish for readability).
    const anchor = new Float32Array([1, 0]);
    const candidates: [string, Float32Array][] = [
      ["exact", new Float32Array([1, 0])], // score 1
      ["close", new Float32Array([0.9, 0.1])], // score 0.9
      ["mid", new Float32Array([0.5, 0.5])], // score 0.5
      ["orthogonal", new Float32Array([0, 1])], // score 0
      ["opposite", new Float32Array([-1, 0])], // score -1
    ];

    it("returns the top k candidates sorted descending by score", () => {
      const result = topKSimilar(anchor, candidates, 3, -Infinity);
      expect(result.map((r) => r.key)).toEqual(["exact", "close", "mid"]);
      expect(result[0].score).toBeCloseTo(1);
      expect(result[1].score).toBeCloseTo(0.9);
      expect(result[2].score).toBeCloseTo(0.5);
    });

    it("filters out scores below minScore", () => {
      const result = topKSimilar(anchor, candidates, 5, 0.4);
      expect(result.map((r) => r.key)).toEqual(["exact", "close", "mid"]);
    });

    it("handles k greater than the candidate count", () => {
      const result = topKSimilar(anchor, candidates, 100, -Infinity);
      expect(result).toHaveLength(candidates.length);
      expect(result.map((r) => r.key)).toEqual(["exact", "close", "mid", "orthogonal", "opposite"]);
    });

    it("returns an empty array for k <= 0", () => {
      expect(topKSimilar(anchor, candidates, 0, -Infinity)).toEqual([]);
      expect(topKSimilar(anchor, candidates, -1, -Infinity)).toEqual([]);
    });

    it("returns an empty array when every candidate is filtered by minScore", () => {
      const result = topKSimilar(anchor, candidates, 5, 2);
      expect(result).toEqual([]);
    });

    it("single pass: does not evaluate more than necessary to maintain a bounded k-sized result", () => {
      // Not a perf-timing assertion (flaky) — instead assert correctness on a
      // larger, unsorted candidate set to make sure the bounded-insertion
      // logic (not a full sort) produces the right order.
      const many: [string, Float32Array][] = Array.from({ length: 50 }, (_, i) => [
        `c${i}`,
        new Float32Array([50 - i, 0]),
      ]);
      const result = topKSimilar(new Float32Array([1, 0]), many, 3, -Infinity);
      expect(result.map((r) => r.key)).toEqual(["c0", "c1", "c2"]);
    });
  });
});

describe("entityVectorStore", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("indexedDB", new IDBFactory());
  });

  afterEach(async () => {
    // putCachedMany's IDB write is fire-and-forget on a macrotask
    // (setTimeout(fn, 0) fallback) — drain it before tearing down globals.
    await new Promise((resolve) => setTimeout(resolve, 0));
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("vectorKey composes model|lang|entityId", async () => {
    const { vectorKey } = await import("./entityVectorStore");
    expect(vectorKey("m1", "en", "Q42")).toBe("m1|en|Q42");
  });

  it("putVectors then getVectors round-trips a Float32Array through T0 (in-memory) alone", async () => {
    const { putVectors, getVectors, vectorKey } = await import("./entityVectorStore");
    const key = vectorKey("m1", "en", "Q1");
    await putVectors([[key, new Float32Array([0.1, 0.2, 0.3])]]);

    const result = await getVectors([key]);
    expect(result.get(key)).toEqual(new Float32Array([0.1, 0.2, 0.3]));
  });

  it("Float32Array survives structured clone through fake-indexeddb: putVectors -> clearVectorMemory -> getVectors", async () => {
    const { putVectors, getVectors, clearVectorMemory, vectorKey } = await import("./entityVectorStore");
    const key = vectorKey("m1", "en", "Q2");
    const original = new Float32Array([0.4, 0.5, 0.6]);

    await putVectors([[key, original]]);
    // Let the fire-and-forget T1 (IDB) write land before wiping T0.
    await new Promise((resolve) => setTimeout(resolve, 0));

    clearVectorMemory();

    const result = await getVectors([key]);
    const revived = result.get(key);
    expect(revived).toBeDefined();
    // fake-indexeddb preserves typed arrays through its structured-clone get/put path, so no
    // extra coercion is needed on read; this guards against a regression if that changes.
    expect(revived instanceof Float32Array).toBe(true);
    expect(Array.from(revived as Float32Array)).toEqual([
      Math.fround(0.4),
      Math.fround(0.5),
      Math.fround(0.6),
    ]);
  });

  it("putVectors accepts a plain number[] and coerces to Float32Array once", async () => {
    const { putVectors, getVectors, vectorKey } = await import("./entityVectorStore");
    const key = vectorKey("m1", "en", "Q3");
    await putVectors([[key, [1, 2, 3]]]);

    const result = await getVectors([key]);
    const value = result.get(key);
    expect(value instanceof Float32Array).toBe(true);
    expect(Array.from(value as Float32Array)).toEqual([1, 2, 3]);
  });

  it("getVectors only returns keys that were actually found", async () => {
    const { putVectors, getVectors, vectorKey } = await import("./entityVectorStore");
    const key = vectorKey("m1", "en", "Q4");
    await putVectors([[key, [1]]]);

    const result = await getVectors([key, vectorKey("m1", "en", "missing")]);
    expect(result.has(key)).toBe(true);
    expect(result.has(vectorKey("m1", "en", "missing"))).toBe(false);
    expect(result.size).toBe(1);
  });

  it("clearVectorMemory empties T0 so a subsequent getVectors falls through to T1", async () => {
    const { putVectors, getVectors, clearVectorMemory, vectorKey } = await import("./entityVectorStore");
    const key = vectorKey("m1", "en", "Q5");
    await putVectors([[key, [9, 9]]]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    clearVectorMemory();

    const result = await getVectors([key]);
    expect(result.get(key)).toEqual(new Float32Array([9, 9]));
  });
});

/**
 * T2 (Supabase community cache) wiring: supabase modules are mocked per-test with `vi.doMock`
 * so each test can choose whether T2 is "configured", exercising the entry point's own branches.
 */
describe("entityVectorStore T2 (Supabase community cache)", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("indexedDB", new IDBFactory());
  });

  afterEach(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.doUnmock("@/shared/api/supabaseClient");
    vi.doUnmock("./supabaseVectorTier");
  });

  it("a key absent from T0/T1 but present in T2 is returned, and warms T1 (write-back)", async () => {
    const key = "m1|en|QT2hit";
    const found = new Float32Array([1, 2, 3]);
    const t2GetMany = vi.fn(async (keys: string[]) => keys.map((k) => (k === key ? found : undefined)));
    const t2PutMany = vi.fn(async () => {});

    vi.doMock("@/shared/api/supabaseClient", () => ({ isSupabaseConfigured: () => true }));
    vi.doMock("./supabaseVectorTier", () => ({
      supabaseVectorTier: { getMany: t2GetMany, putMany: t2PutMany },
    }));

    const { getVectors, clearVectorMemory } = await import("./entityVectorStore");

    const result = await getVectors([key]);
    expect(result.get(key)).toEqual(found);
    expect(t2GetMany).toHaveBeenCalledWith([key]);

    // Let the fire-and-forget T1 (IDB) write-back land.
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Wipe T0 only; if the write-back landed in T1, this lookup must be
    // served from IDB WITHOUT consulting T2 again.
    clearVectorMemory();
    t2GetMany.mockClear();

    const again = await getVectors([key]);
    expect(again.get(key)).toEqual(found);
    expect(t2GetMany).not.toHaveBeenCalled();
  });

  it("a T2 miss for every key leaves getVectors' result empty (no crash, nothing to warm)", async () => {
    const key = "m1|en|QT2miss";
    const t2GetMany = vi.fn(async (keys: string[]) => keys.map(() => undefined));
    const t2PutMany = vi.fn(async () => {});

    vi.doMock("@/shared/api/supabaseClient", () => ({ isSupabaseConfigured: () => true }));
    vi.doMock("./supabaseVectorTier", () => ({
      supabaseVectorTier: { getMany: t2GetMany, putMany: t2PutMany },
    }));

    const { getVectors } = await import("./entityVectorStore");
    const result = await getVectors([key]);

    expect(result.has(key)).toBe(false);
    expect(t2PutMany).not.toHaveBeenCalled();
  });

  it("putVectors contributes coerced entries to T2 when configured", async () => {
    const t2PutMany = vi.fn(async () => {});

    vi.doMock("@/shared/api/supabaseClient", () => ({ isSupabaseConfigured: () => true }));
    vi.doMock("./supabaseVectorTier", () => ({
      supabaseVectorTier: { getMany: vi.fn(async (keys: string[]) => keys.map(() => undefined)), putMany: t2PutMany },
    }));

    const { putVectors, vectorKey } = await import("./entityVectorStore");
    const key = vectorKey("m1", "en", "Qput");
    await putVectors([[key, [1, 2, 3]]]);

    expect(t2PutMany).toHaveBeenCalledWith([[key, new Float32Array([1, 2, 3])]]);
  });

  it("putVectors does NOT contribute to T2 when unconfigured (real isSupabaseConfigured, env unset)", async () => {
    // Deliberately do NOT mock @/shared/api/supabaseClient; its real isSupabaseConfigured()
    // reads the test env, which has no VITE_SUPABASE_* vars set, so it resolves false.
    const t2PutMany = vi.fn(async () => {});
    vi.doMock("./supabaseVectorTier", () => ({
      supabaseVectorTier: { getMany: vi.fn(async (keys: string[]) => keys.map(() => undefined)), putMany: t2PutMany },
    }));

    const { putVectors, vectorKey } = await import("./entityVectorStore");
    const key = vectorKey("m1", "en", "Qnoput");
    await putVectors([[key, [1, 2, 3]]]);

    expect(t2PutMany).not.toHaveBeenCalled();
  });
});

describe("queryScoreCache", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("indexedDB", new IDBFactory());
  });

  afterEach(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("scoreKeyPrefix is stable and deterministic for the same model+lang+queryText", async () => {
    const { scoreKeyPrefix } = await import("./queryScoreCache");
    const a = await scoreKeyPrefix("m1", "en", "hello world");
    const b = await scoreKeyPrefix("m1", "en", "hello world");
    const c = await scoreKeyPrefix("m1", "en", "different text");
    const d = await scoreKeyPrefix("m1", "fr", "hello world");

    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).not.toBe(d); // lang must be part of the composition, not just model+hash
    expect(a.startsWith("m1|en|")).toBe(true);
  });

  it("putScores then getScores round-trips scores keyed by prefix + qid", async () => {
    const { scoreKeyPrefix, putScores, getScores } = await import("./queryScoreCache");
    const prefix = await scoreKeyPrefix("m1", "en", "some query");

    await putScores(prefix, [
      ["Q1", 0.9],
      ["Q2", 0.5],
    ]);

    const scores = await getScores(prefix, ["Q1", "Q2", "Q3"]);
    expect(scores.get("Q1")).toBeCloseTo(0.9);
    expect(scores.get("Q2")).toBeCloseTo(0.5);
    expect(scores.has("Q3")).toBe(false);
  });

  it("respects the 30-day TTL: present before expiry, absent after", async () => {
    const { scoreKeyPrefix, putScores, getScores, EMBEDDING_SCORE_TTL_MS } = await import(
      "./queryScoreCache"
    );
    expect(EMBEDDING_SCORE_TTL_MS).toBe(30 * 24 * 60 * 60 * 1000);

    const nowSpy = vi.spyOn(Date, "now");
    nowSpy.mockReturnValue(0);

    const prefix = await scoreKeyPrefix("m1", "en", "ttl query");
    await putScores(prefix, [["Q1", 0.7]]);

    // Read back well before expiry.
    nowSpy.mockReturnValue(EMBEDDING_SCORE_TTL_MS - 1000);
    const fresh = await getScores(prefix, ["Q1"]);
    expect(fresh.get("Q1")).toBeCloseTo(0.7);

    // Read back well past expiry.
    nowSpy.mockReturnValue(EMBEDDING_SCORE_TTL_MS + 1000);
    const expired = await getScores(prefix, ["Q1"]);
    expect(expired.has("Q1")).toBe(false);
  });

  it("different query prefixes do not collide on the same qid", async () => {
    const { scoreKeyPrefix, putScores, getScores } = await import("./queryScoreCache");
    const prefixA = await scoreKeyPrefix("m1", "en", "query a");
    const prefixB = await scoreKeyPrefix("m1", "en", "query b");

    await putScores(prefixA, [["Q1", 0.1]]);
    await putScores(prefixB, [["Q1", 0.9]]);

    expect((await getScores(prefixA, ["Q1"])).get("Q1")).toBeCloseTo(0.1);
    expect((await getScores(prefixB, ["Q1"])).get("Q1")).toBeCloseTo(0.9);
  });

  it("getScores/putScores on an empty list is a no-op that resolves cleanly", async () => {
    const { putScores, getScores } = await import("./queryScoreCache");
    await expect(putScores("prefix", [])).resolves.toBeUndefined();
    await expect(getScores("prefix", [])).resolves.toEqual(new Map());
  });
});
