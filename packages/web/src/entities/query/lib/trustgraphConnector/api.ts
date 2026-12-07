import type { GraphPayload } from "@semantra/core";
import type {
  TrustGraphCollection,
  TrustGraphCollectionState,
  TrustGraphDocument,
  TrustGraphEntityHit,
  TrustGraphStatus,
} from "@semantra/core/api";

import { client } from "@/shared/api/apiClient";

export type { TrustGraphCollection, TrustGraphCollectionState };

/** The server's words for a failed call, else a plain line. */
const fail = (error: unknown, fallback: string): never => {
  const message = (error as { error?: { message?: string } } | undefined)?.error?.message;
  throw new Error(message ?? fallback);
};

const UNREACHABLE = "TrustGraph cannot be reached.";

export const trustGraphStatus = async (): Promise<TrustGraphStatus> => {
  const { data, error } = await client.GET("/trustgraph/status");
  return data ?? fail(error, UNREACHABLE);
};

export const listCollections = async (): Promise<TrustGraphCollection[]> => {
  const { data, error } = await client.GET("/trustgraph/collections");
  return data?.collections ?? fail(error, UNREACHABLE);
};

export const saveCollection = async (id: string, name: string): Promise<TrustGraphCollection> => {
  const { data, error } = await client.PUT("/trustgraph/collections/{collection}", {
    params: { path: { collection: id } },
    body: { name },
  });
  return data ?? fail(error, UNREACHABLE);
};

export const fetchCollectionState = async (id: string): Promise<TrustGraphCollectionState> => {
  const { data, error } = await client.GET("/trustgraph/collections/{collection}", { params: { path: { collection: id } } });
  return data ?? fail(error, UNREACHABLE);
};

const toBase64 = async (file: File): Promise<string> => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

export const addDocument = async (
  id: string,
  file: File,
  kind: "application/pdf" | "text/plain" | "text/markdown",
): Promise<TrustGraphDocument> => {
  const { data, error } = await client.POST("/trustgraph/collections/{collection}/documents", {
    params: { path: { collection: id } },
    body: { title: file.name, kind, content: await toBase64(file) },
  });
  return data ?? fail(error, UNREACHABLE);
};

export const fetchCollectionGraph = async (id: string, signal?: AbortSignal): Promise<GraphPayload> => {
  const { data, error } = await client.GET("/trustgraph/collections/{collection}/graph", {
    params: { path: { collection: id } },
    ...(signal ? { signal } : {}),
  });
  return data ?? fail(error, UNREACHABLE);
};

export const fetchNeighbours = async (
  id: string,
  query: { node: string; depth: 0 | 1 | 2; direction: "in" | "out" | "both"; limit: number },
  signal?: AbortSignal,
): Promise<GraphPayload> => {
  const { data, error } = await client.GET("/trustgraph/collections/{collection}/neighbours", {
    params: { path: { collection: id }, query: { ...query, depth: Math.max(1, query.depth) } },
    ...(signal ? { signal } : {}),
  });
  return data ?? fail(error, UNREACHABLE);
};

export const searchCollection = async (
  id: string,
  query: { q: string; by: "name" | "meaning"; limit: number },
  signal?: AbortSignal,
): Promise<TrustGraphEntityHit[]> => {
  const { data, error } = await client.GET("/trustgraph/collections/{collection}/search", {
    params: { path: { collection: id }, query },
    ...(signal ? { signal } : {}),
  });
  return data?.hits ?? fail(error, UNREACHABLE);
};
