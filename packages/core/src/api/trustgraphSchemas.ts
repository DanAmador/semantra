import { z } from "zod";

import { GraphPayloadSchema } from "./graphSchemas";

/**
 * The local TrustGraph, as the server exposes it (`/trustgraph/*`). One TrustGraph collection is
 * one Dataset; its id is the collection's.
 */

export const TrustGraphCollectionIdSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,62}$/, "Lowercase letters, digits and dashes");

export const TrustGraphStatusSchema = z.object({
  reachable: z.boolean(),
  flow: z.string(),
  flowReady: z.boolean(),
});

export const TrustGraphCollectionSchema = z.object({
  id: TrustGraphCollectionIdSchema,
  name: z.string().min(1),
  description: z.string(),
});

export const TrustGraphCollectionsSchema = z.object({ collections: z.array(TrustGraphCollectionSchema) });

export const TrustGraphSaveCollectionSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(2000).optional(),
});

export const TrustGraphDocumentSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  kind: z.string(),
  addedAt: z.string(),
});

export const TrustGraphAddDocumentSchema = z.object({
  title: z.string().trim().min(1).max(300),
  /** MIME type: application/pdf, text/plain or text/markdown. */
  kind: z.enum(["application/pdf", "text/plain", "text/markdown"]),
  /** The file, base64. */
  content: z.string().min(1),
});

export const TrustGraphCollectionStateSchema = z.object({
  documents: z.array(TrustGraphDocumentSchema),
  facts: z.number().int().nonnegative(),
  extracting: z.boolean(),
});

export const TrustGraphNeighboursQuerySchema = z.object({
  node: z.string().min(1),
  depth: z.coerce.number().int().min(0).max(2).default(1),
  direction: z.enum(["in", "out", "both"]).default("both"),
  limit: z.coerce.number().int().min(1).max(500).default(80),
});

export const TrustGraphSearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(300),
  /** `name`: entities whose name has the words; `meaning`: nearest by graph embeddings. */
  by: z.enum(["name", "meaning"]).default("name"),
  limit: z.coerce.number().int().min(1).max(200).default(20),
});

/** A collection's graph, or part of it: entities as nodes, relationships as links. */
export const TrustGraphGraphSchema = GraphPayloadSchema;

export const TrustGraphEntityHitSchema = z.object({
  nodeId: z.string().min(1),
  label: z.string(),
  description: z.string().optional(),
  score: z.number(),
});

export const TrustGraphSearchResultSchema = z.object({ hits: z.array(TrustGraphEntityHitSchema) });

export type TrustGraphStatus = z.infer<typeof TrustGraphStatusSchema>;
export type TrustGraphCollection = z.infer<typeof TrustGraphCollectionSchema>;
export type TrustGraphDocument = z.infer<typeof TrustGraphDocumentSchema>;
export type TrustGraphCollectionState = z.infer<typeof TrustGraphCollectionStateSchema>;
export type TrustGraphEntityHit = z.infer<typeof TrustGraphEntityHitSchema>;
