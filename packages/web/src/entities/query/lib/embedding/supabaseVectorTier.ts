/**
 * Shared community-scale cache for entity vectors, backed by a Supabase Postgres table
 * with pgvector, consulted between local IDB and the network origin. Env-gated: a no-op
 * unless VITE_SUPABASE_URL/ANON_KEY are set. Never throws; degrades to cache-miss on any error.
 */
import type { VectorTier } from "./entityVectorStore";

import { supabase } from "@/shared/api/supabaseClient";

const TABLE = "entity_vectors";
const VECTOR_DIM = 512;
// GET .in() is URL-length bounded, so chunk both read and write batches.
const SUPABASE_CHUNK = 200;

const chunk = <T,>(items: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
};

/**
 * pgvector round-trips through supabase-js as a string like "[0.1,0.2,...]", but a
 * plain `number[]` is tolerated too. Never throws; parse failure or dimension mismatch returns `undefined`.
 */
const parseEmbedding = (raw: unknown): Float32Array | undefined => {
  try {
    const arr = typeof raw === "string" ? (JSON.parse(raw) as unknown) : raw;
    if (!Array.isArray(arr) || arr.length !== VECTOR_DIM) return undefined;
    return Float32Array.from(arr as number[]);
  } catch {
    return undefined;
  }
};

interface EntityVectorRow {
  key: string;
  embedding: unknown;
}

const getMany = async (keys: string[]): Promise<(Float32Array | undefined)[]> => {
  const client = supabase;
  if (!client || keys.length === 0) return keys.map(() => undefined);

  const byKey = new Map<string, Float32Array>();

  await Promise.all(
    chunk(keys, SUPABASE_CHUNK).map(async (batch) => {
      try {
        const { data, error } = await client.from(TABLE).select("key, embedding").in("key", batch);
        if (error || !data) return;
        for (const row of data as EntityVectorRow[]) {
          const vec = parseEmbedding(row.embedding);
          if (vec !== undefined) byKey.set(row.key, vec);
        }
      } catch {
        // Best-effort: this chunk contributes nothing, never throw.
      }
    })
  );

  return keys.map((k) => byKey.get(k));
};

const putMany = async (entries: [string, Float32Array][]): Promise<void> => {
  const client = supabase;
  if (!client || entries.length === 0) return;

  await Promise.all(
    chunk(entries, SUPABASE_CHUNK).map(async (batch) => {
      const rows = batch.map(([key, vec]) => ({ key, embedding: Array.from(vec) }));
      try {
        await client.from(TABLE).upsert(rows, { onConflict: "key", ignoreDuplicates: true });
      } catch {
        // Best-effort community contribution: never throw.
      }
    })
  );
};

export const supabaseVectorTier: VectorTier = { getMany, putMany };
