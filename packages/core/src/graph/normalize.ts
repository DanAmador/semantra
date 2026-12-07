import type { GraphLink, GraphNode, GraphPayload, LinkInput, NodeInput } from "../../index";
import { generateUUID } from "../uuid";

// Shared normalization for graph nodes/links across server and client: IDs are stable strings
// (UUID preferred over db identity), tags are always string arrays, and properties exclude reserved keys.

/** Normalizes a Neo4j/Memgraph node result to GraphNode; ID falls back through properties.id, fallbackId, identity, generated UUID. */
export function normalizeNode(
  node: {
    properties?: Record<string, unknown> | null;
    identity?: { toString(): string } | string | number;
  },
  fallbackId?: string
): GraphNode {
  const props = node.properties ?? {};
  const { id, label, type, tags, ...rest } = props as Record<string, unknown>;

  let stableId: string;
  if (id && typeof id === "string" && id.trim()) {
    stableId = id.trim();
  } else if (fallbackId) {
    stableId = fallbackId;
  } else if (node.identity) {
    const identityStr =
      typeof node.identity === "string"
        ? node.identity
        : typeof node.identity === "number"
          ? String(node.identity)
          : node.identity.toString();
    stableId = identityStr;
  } else {
    stableId = generateUUID();
  }

  return {
    id: stableId,
    label: label && typeof label === "string" ? label.trim() : undefined,
    type: type && typeof type === "string" ? type.trim() : undefined,
    tags: normalizeTags(tags),
    properties: Object.keys(rest).length > 0 ? rest : undefined,
  };
}

/** Normalizes a Neo4j/Memgraph relationship to GraphLink; sourceId/targetId must be supplied explicitly, not derived from the relationship. */
export function normalizeLink(
  rel: {
    properties?: Record<string, unknown> | null;
    identity?: { toString(): string } | string | number;
    type?: string;
  },
  sourceId: string,
  targetId: string
): GraphLink {
  const props = rel.properties ?? {};
  const { edgeId, type, tags, reasoning, ...rest } = props as Record<string, unknown>;

  let stableId: string;
  if (edgeId && typeof edgeId === "string" && edgeId.trim()) {
    stableId = edgeId.trim();
  } else if (rel.identity) {
    const identityStr =
      typeof rel.identity === "string"
        ? rel.identity
        : typeof rel.identity === "number"
          ? String(rel.identity)
          : rel.identity.toString();
    stableId = identityStr;
  } else {
    stableId = generateUUID();
  }

  return {
    id: stableId,
    source: String(sourceId).trim(),
    target: String(targetId).trim(),
    type: type && typeof type === "string" ? type.trim() : rel.type ? rel.type.trim() : undefined,
    tags: normalizeTags(tags),
    reasoning: reasoning && typeof reasoning === "string" ? reasoning.trim() : undefined,
    properties: Object.keys(rest).length > 0 ? rest : undefined,
  };
}

export function normalizeNodeInput(input: NodeInput): NodeInput & { id: string } {
  const id = input.id && typeof input.id === "string" && input.id.trim() ? input.id.trim() : generateUUID();

  return {
    ...input,
    id,
    label: input.label && typeof input.label === "string" ? input.label.trim() : input.label,
    type: input.type && typeof input.type === "string" ? input.type.trim() : input.type,
    tags: normalizeTags(input.tags),
  };
}

export function normalizeLinkInput(input: LinkInput): LinkInput & { id: string } {
  const id = input.id && typeof input.id === "string" && input.id.trim() ? input.id.trim() : generateUUID();

  return {
    ...input,
    id,
    source: input.source && typeof input.source === "string" ? input.source.trim() : input.source,
    target: input.target && typeof input.target === "string" ? input.target.trim() : input.target,
    type: input.type && typeof input.type === "string" ? input.type.trim() : input.type,
    tags: normalizeTags(input.tags),
    reasoning: input.reasoning && typeof input.reasoning === "string" ? input.reasoning.trim() : input.reasoning,
  };
}

/** Normalizes a GraphPayload so all IDs are strings and tags are arrays. */
export function normalizeGraphPayload<T extends GraphNode = GraphNode, L extends GraphLink = GraphLink>(
  payload: GraphPayload<T, L>
): GraphPayload<GraphNode, GraphLink> {
  return {
    nodes: payload.nodes.map((node) => ({
      ...node,
      id: String(node.id).trim(),
      label: node.label ? String(node.label).trim() : undefined,
      type: node.type ? String(node.type).trim() : undefined,
      tags: normalizeTags(node.tags),
    })),
    links: payload.links.map((link) => ({
      ...link,
      id: String(link.id).trim(),
      source: String(link.source).trim(),
      target: String(link.target).trim(),
      type: link.type ? String(link.type).trim() : undefined,
      tags: normalizeTags(link.tags),
      reasoning: link.reasoning ? String(link.reasoning).trim() : undefined,
    })),
  };
}

/** Coerces tags to a string array, handling JSON-stringified arrays (e.g. from Neo4j), plain arrays, and null/undefined. */
function normalizeTags(tags: unknown): string[] | undefined {
  if (tags === null || tags === undefined) {
    return undefined;
  }

  if (Array.isArray(tags)) {
    const normalized = tags
      .map((tag) => (typeof tag === "string" ? tag.trim() : String(tag).trim()))
      .filter((tag) => tag.length > 0);
    return normalized.length > 0 ? normalized : undefined;
  }

  if (typeof tags === "string") {
    try {
      const parsed = JSON.parse(tags);
      if (Array.isArray(parsed)) {
        return normalizeTags(parsed);
      }
    } catch {
      const trimmed = tags.trim();
      return trimmed.length > 0 ? [trimmed] : undefined;
    }
  }

  return undefined;
}

