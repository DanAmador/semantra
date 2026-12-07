import { z } from 'zod';

export interface GraphNode {
  id: string;
  label?: string;
  type?: string;
  tags?: string[];
  properties?: Record<string, unknown>;
}

export interface GraphLink {
  id: string;
  source: string;
  target: string;
  type?: string;
  tags?: string[];
  properties?: Record<string, unknown>;
  reasoning?: string;
}

export interface GraphPayload<
  N extends GraphNode = GraphNode,
  L extends GraphLink = GraphLink
> {
  nodes: N[];
  links: L[];
}

export const GraphNodeSchema = z.object({
  id: z.string().min(1).trim(),
  label: z.string().min(1).trim().optional(),
  type: z.string().min(1).trim().optional(),
  tags: z.array(z.string().min(1).trim()).optional(),
  properties: z.record(z.string(), z.unknown()).optional(),
});

export const GraphLinkSchema = z.object({
  id: z.string().min(1).trim(),
  source: z.string().min(1).trim(),
  target: z.string().min(1).trim(),
  type: z.string().min(1).trim().optional(),
  tags: z.array(z.string().min(1).trim()).optional(),
  properties: z.record(z.string(), z.unknown()).optional(),
  reasoning: z.string().min(1).trim().optional(),
});

export const GraphPayloadSchema = z.object({
  nodes: z.array(GraphNodeSchema),
  links: z.array(GraphLinkSchema),
});

// Make inputs nullable/optional versions of canonical graph contracts
type Inputify<T> = {
  [K in keyof T]: T[K] extends string ? T[K] | null : T[K] | null | undefined;
};

// For creating/updating nodes and agent extraction: nullable id (new nodes),
// nullable fields (OpenAI schema), plus labels for Neo4j node creation.
type NodeInputBase = Inputify<GraphNode>;
export type NodeInput = {
  id: NodeInputBase['id'];
  label: NodeInputBase['label'];
  type: NodeInputBase['type'];
  labels?: string[] | null;
  kind?: string | null;
} & Partial<Omit<NodeInputBase, 'id' | 'label' | 'type'>>;

// LinkInput is used for creating/updating links and agent extraction
// Based on GraphLink but with nullable id and nullable fields for input flexibility
type LinkInputBase = Inputify<GraphLink>;
export type LinkInput = {
  id: LinkInputBase['id'];
  source: string;
  target: string;
  sourceLabel?: string | null;
  targetLabel?: string | null;
  type: LinkInputBase['type'];
  reasoning?: string | null;
  kind?: string | null;
} & Partial<Omit<LinkInputBase, 'id' | 'source' | 'target' | 'type' | 'reasoning'>>;

/** Canonical ingest/update payload for web + server mutation flows; distinct from GraphPayload because NodeInput/LinkInput allow nullable fields. */
export interface GraphInputPayload<
  N extends NodeInput = NodeInput,
  L extends LinkInput = LinkInput
> {
  nodes: N[];
  links: L[];
}

export const NodeSchema = z.object({
  id: z.union([z.string().min(1).trim(), z.null()]),
  label: z.union([z.string().min(1).trim(), z.null()]),
  type: z.union([z.string().min(1).trim(), z.null()]),
  tags: z.union([z.array(z.string().min(1).trim()), z.null()]).optional(),
  labels: z.union([z.array(z.string().min(1).trim()), z.null()]).optional(),
  properties: z.record(z.string(), z.unknown()).nullable().optional(),
  kind: z.union([z.string().min(1).trim(), z.null()]).optional(),
}) satisfies z.ZodType<NodeInput>;

export const LinkSchema = z.object({
  id: z.union([z.string().min(1).trim(), z.null()]),
  source: z.string().min(1).trim(),
  target: z.string().min(1).trim(),
  type: z.union([z.string().min(1).trim(), z.null()]),
  sourceLabel: z.union([z.string().min(1).trim(), z.null()]).optional(),
  targetLabel: z.union([z.string().min(1).trim(), z.null()]).optional(),
  tags: z.union([z.array(z.string().min(1).trim()), z.null()]).optional(),
  properties: z.record(z.string(), z.unknown()).nullable().optional(),
  reasoning: z.union([z.string().min(1).trim(), z.null()]).optional(),
  kind: z.union([z.string().min(1).trim(), z.null()]).optional(),
}) satisfies z.ZodType<LinkInput>;
