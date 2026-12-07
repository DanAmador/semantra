import type {
  NodeSearchResult,
  SemanticLinkAttributes,
  SemanticNodeAttributes,
} from "../../semanticBrain.types";
import type { BrainCore } from "../core/types";

export interface SearchFeatureAPI<N extends SemanticNodeAttributes> {
  searchNodes: (query: string, limit?: number) => NodeSearchResult<N>[];
}

export interface NodeSearchSource<N extends SemanticNodeAttributes> {
  forEachNode(callback: (nodeId: string, attributes: N) => void): void;
}

export function searchFeature<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
>(core: BrainCore<N, L>): SearchFeatureAPI<N> {
  return {
    searchNodes: (query: string, limit = 8) =>
      searchNodesInGraph(core.graph, query, limit),
  };
}

const searchNodesInGraph = <N extends SemanticNodeAttributes>(
  graph: NodeSearchSource<N>,
  query: string,
  limit = 8
): NodeSearchResult<N>[] => {
  const normalized = normalizeSearchQuery(query);
  if (!normalized) return [];

  const matches: NodeSearchResult<N>[] = [];
  graph.forEachNode((nodeId, attributes) => {
    const label = resolveNodeLabel(attributes, nodeId);
    const haystack = buildNodeSearchText(attributes, label);
    const score = computeFuzzyScore(haystack, normalized);
    if (score === null) return;

    matches.push({
      id: nodeId,
      label,
      type: attributes.type ?? null,
      score,
      attributes,
    });
  });

  matches.sort((a, b) => a.score - b.score);
  return matches.slice(0, limit);
};

export const normalizeSearchQuery = (query: string) =>
  query.trim().toLowerCase();

export const resolveNodeLabel = (
  node: SemanticNodeAttributes,
  fallbackId: string | number
) => (node.label ?? String(fallbackId)).toString();

export const buildNodeSearchText = (
  node: SemanticNodeAttributes,
  label: string
) =>
  [
    label,
    node.summary,
    node.description,
    node.type,
    ...(node.tags ?? []),
  ]
    .map((value) => (value ? String(value).toLowerCase() : ""))
    .filter(Boolean)
    .join(" ");

export const computeFuzzyScore = (
  text: string,
  query: string
): number | null => {
  if (!text || !query) {
    return null;
  }

  const directIndex = text.indexOf(query);
  if (directIndex >= 0) {
    return directIndex;
  }

  let score = 0;
  let cursor = 0;
  for (const char of query) {
    const nextIndex = text.indexOf(char, cursor);
    if (nextIndex === -1) {
      return null;
    }
    score += nextIndex - cursor;
    cursor = nextIndex + 1;
  }

  return score + (text.length - cursor);
};
