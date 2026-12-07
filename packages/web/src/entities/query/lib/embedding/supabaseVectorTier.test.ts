import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `supabaseVectorTier` imports the client from `@/shared/api/supabaseClient`, mocked at that
 * boundary via a `vi.hoisted` getter so each test can swap in a fresh fake client (or `null`).
 */
const holder = vi.hoisted(() => ({ current: null as SupabaseMock | null }));

vi.mock("@/shared/api/supabaseClient", () => ({
  get supabase() {
    return holder.current;
  },
}));

interface SelectResult {
  data?: { key: string; embedding: unknown }[] | null;
  error?: unknown;
}

interface SupabaseMock {
  from: ReturnType<typeof vi.fn>;
  fromCalls: string[];
  inCalls: string[][];
  upsertCalls: { rows: { key: string; embedding: number[] }[]; options: unknown }[];
}

const makeSupabaseMock = (opts: {
  select?: (chunk: string[]) => SelectResult | Promise<SelectResult>;
  selectThrows?: boolean;
  upsertThrows?: boolean;
}): SupabaseMock => {
  const fromCalls: string[] = [];
  const inCalls: string[][] = [];
  const upsertCalls: { rows: { key: string; embedding: number[] }[]; options: unknown }[] = [];

  const from = vi.fn((table: string) => {
    fromCalls.push(table);
    return {
      select: vi.fn(() => ({
        in: vi.fn(async (_col: string, values: string[]) => {
          inCalls.push(values);
          if (opts.selectThrows) throw new Error("boom");
          return opts.select ? await opts.select(values) : { data: [], error: null };
        }),
      })),
      upsert: vi.fn(async (rows: { key: string; embedding: number[] }[], options: unknown) => {
        upsertCalls.push({ rows, options });
        if (opts.upsertThrows) throw new Error("boom");
        return { data: null, error: null };
      }),
    };
  });

  return { from, fromCalls, inCalls, upsertCalls };
};

const VECTOR_DIM = 512;
// `Math.fround` so raw-number expectations match `Array.from(Float32Array)`
// exactly (avoids float32-rounding mismatches in equality assertions).
const vec = (fill: number, dim = VECTOR_DIM): number[] => new Array(dim).fill(Math.fround(fill));

describe("supabaseVectorTier", () => {
  beforeEach(() => {
    holder.current = null;
  });

  describe("unconfigured (supabase === null)", () => {
    it("getMany returns all-undefined without touching the client", async () => {
      const { supabaseVectorTier } = await import("./supabaseVectorTier");
      const result = await supabaseVectorTier.getMany(["a", "b"]);
      expect(result).toEqual([undefined, undefined]);
    });

    it("putMany is a no-op that resolves cleanly with no client to call", async () => {
      holder.current = null;
      const { supabaseVectorTier } = await import("./supabaseVectorTier");
      await expect(
        supabaseVectorTier.putMany([["k1", Float32Array.from(vec(0.1))]])
      ).resolves.toBeUndefined();
    });
  });

  describe("getMany (configured)", () => {
    it("returns a positional array aligned to input keys; missing key -> undefined", async () => {
      const found = vec(0.5);
      holder.current = makeSupabaseMock({
        select: () => ({ data: [{ key: "present", embedding: found }], error: null }),
      });
      const { supabaseVectorTier } = await import("./supabaseVectorTier");

      const result = await supabaseVectorTier.getMany(["present", "missing"]);
      expect(result).toHaveLength(2);
      expect(result[0]).toEqual(Float32Array.from(found));
      expect(result[1]).toBeUndefined();
    });

    it("parses the pgvector string form \"[...]\"", async () => {
      const found = vec(0.25);
      holder.current = makeSupabaseMock({
        select: () => ({ data: [{ key: "k1", embedding: JSON.stringify(found) }], error: null }),
      });
      const { supabaseVectorTier } = await import("./supabaseVectorTier");

      const result = await supabaseVectorTier.getMany(["k1"]);
      expect(result[0]).toEqual(Float32Array.from(found));
    });

    it("parses the plain number[] form", async () => {
      const found = vec(0.75);
      holder.current = makeSupabaseMock({
        select: () => ({ data: [{ key: "k1", embedding: found }], error: null }),
      });
      const { supabaseVectorTier } = await import("./supabaseVectorTier");

      const result = await supabaseVectorTier.getMany(["k1"]);
      expect(result[0]).toEqual(Float32Array.from(found));
    });

    it("treats a wrong-dimension row as undefined", async () => {
      holder.current = makeSupabaseMock({
        select: () => ({ data: [{ key: "k1", embedding: vec(0.1, 10) }], error: null }),
      });
      const { supabaseVectorTier } = await import("./supabaseVectorTier");

      const result = await supabaseVectorTier.getMany(["k1"]);
      expect(result[0]).toBeUndefined();
    });

    it("a query `error` yields all-undefined without throwing", async () => {
      holder.current = makeSupabaseMock({
        select: () => ({ data: null, error: new Error("rls denied") }),
      });
      const { supabaseVectorTier } = await import("./supabaseVectorTier");

      await expect(supabaseVectorTier.getMany(["k1", "k2"])).resolves.toEqual([undefined, undefined]);
    });

    it("a thrown query yields all-undefined without throwing", async () => {
      holder.current = makeSupabaseMock({ selectThrows: true });
      const { supabaseVectorTier } = await import("./supabaseVectorTier");

      await expect(supabaseVectorTier.getMany(["k1", "k2"])).resolves.toEqual([undefined, undefined]);
    });

    it("getMany on an empty key list is a no-op that resolves cleanly", async () => {
      const mock = makeSupabaseMock({});
      holder.current = mock;
      const { supabaseVectorTier } = await import("./supabaseVectorTier");

      await expect(supabaseVectorTier.getMany([])).resolves.toEqual([]);
      expect(mock.from).not.toHaveBeenCalled();
    });
  });

  describe("putMany (configured)", () => {
    it("calls upsert with onConflict: key, ignoreDuplicates: true and Array.from(vec) rows", async () => {
      const mock = makeSupabaseMock({});
      holder.current = mock;
      const { supabaseVectorTier } = await import("./supabaseVectorTier");

      const entries: [string, Float32Array][] = [["k1", Float32Array.from(vec(0.2))]];
      await supabaseVectorTier.putMany(entries);

      expect(mock.upsertCalls).toHaveLength(1);
      expect(mock.upsertCalls[0].options).toEqual({ onConflict: "key", ignoreDuplicates: true });
      expect(mock.upsertCalls[0].rows).toEqual([{ key: "k1", embedding: vec(0.2) }]);
    });

    it("chunks entries by SUPABASE_CHUNK (200) across multiple upsert calls", async () => {
      const mock = makeSupabaseMock({});
      holder.current = mock;
      const { supabaseVectorTier } = await import("./supabaseVectorTier");

      const entries: [string, Float32Array][] = Array.from({ length: 250 }, (_, i) => [
        `k${i}`,
        Float32Array.from(vec(0)),
      ]);
      await supabaseVectorTier.putMany(entries);

      expect(mock.upsertCalls).toHaveLength(2);
      expect(mock.upsertCalls[0].rows).toHaveLength(200);
      expect(mock.upsertCalls[1].rows).toHaveLength(50);
    });

    it("a thrown upsert never throws out of putMany (best-effort)", async () => {
      holder.current = makeSupabaseMock({ upsertThrows: true });
      const { supabaseVectorTier } = await import("./supabaseVectorTier");

      await expect(
        supabaseVectorTier.putMany([["k1", Float32Array.from(vec(0.1))]])
      ).resolves.toBeUndefined();
    });

    it("putMany on an empty entries list is a no-op that resolves cleanly", async () => {
      const mock = makeSupabaseMock({});
      holder.current = mock;
      const { supabaseVectorTier } = await import("./supabaseVectorTier");

      await expect(supabaseVectorTier.putMany([])).resolves.toBeUndefined();
      expect(mock.from).not.toHaveBeenCalled();
    });
  });
});
