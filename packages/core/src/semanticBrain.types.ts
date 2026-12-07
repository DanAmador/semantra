import type { GraphLink, GraphNode, GraphPayload, NodeInput, LinkInput } from "..";
export type { NodeInput, LinkInput };

export type SemanticMetadata = Record<string, unknown>;

interface SemanticBaseAttributes {
  type?: string;
  tags?: string[];
}

/** Core node attributes: structural only, no UI concerns. */
export interface SemanticNodeAttributes
  extends GraphNode,
  SemanticBaseAttributes {
  active?: boolean;
  label: string;
  summary?: string;
  description?: string;
}

/** Core link attributes: structural only, no UI concerns. */
export interface SemanticLinkAttributes
  extends GraphLink,
  SemanticBaseAttributes {
  weight?: number;
  active?: boolean;
  bidirectional?: boolean;
  reasoning?: string;
}

/** Graph payload for SemanticBrain, no render attributes. */
export type SemanticGraphPayload<
  N extends SemanticNodeAttributes = SemanticNodeAttributes,
  L extends SemanticLinkAttributes = SemanticLinkAttributes
> = GraphPayload<N, L>;

export interface ExplanationConstraints {
  maxDepth?: number;      // default: 5
  maxCost?: number;        // default: 100
  allowedPredicates?: string[];
}

export interface ExplanationParams {
  anchorNodeId: string;
  targetNodeIds: string[];
  constraints?: ExplanationConstraints;
}

export interface ExplanationPath {
  targetId: string;
  nodes: string[];
  edgeKeys: string[];
  cost: number;
  length: number;
}

export interface ExplanationResult {
  nodes: Set<string>;
  edges: Set<string>;
  paths: ExplanationPath[];
  totalCost: number;
}

export interface NodeSearchResult<N extends SemanticNodeAttributes = SemanticNodeAttributes> {
  id: string;
  label: string;
  type: string | null;
  score: number;
  attributes: N;
}

export interface ExportGraphOptions {
  includeInactive?: boolean;
}

export interface SmartIngestOptions {
  ontology?: {
    nodeTypes?: string[];
    linkTypes?: string[];
  };
  replace?: boolean;
  context?: {
    chunk?: string;
    coMentions?: string[];
    chunkIndex?: number;
  };
}

export interface IngestResult<N extends SemanticNodeAttributes = SemanticNodeAttributes, L extends SemanticLinkAttributes = SemanticLinkAttributes> {
  nodes: Array<{ node: N; status: 'created' | 'merged' | 'unchanged' }>;
  links: Array<{ link: L; status: 'created' | 'merged' | 'duplicate' | 'purgatory' }>;
}
