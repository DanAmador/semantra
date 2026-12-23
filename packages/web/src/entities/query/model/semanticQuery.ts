import type { NoteGroup } from "./namedQuery";

import { parseImportedSceneId } from "@/entities/query/lib/importedConnector/identity";
import { clamp } from "@/shared/lib/math";

// The sink runtime's own descriptor: the key its result store registers under and the shape its
// fan-out passes around. Deliberately NOT a `RemoteQueryPlan`: a sink names no source and is
// never executed as a connector plan, nor persisted (the durable shape is `SinkProducer`).
export interface SemanticQueryDescriptor {
  id: string;
  source: string;
  params: Record<string, unknown>;
}

// The only mode ever branched on is "sink"; a non-sink query simply omits `mode`. `isSemanticMode`
// still coerces any legacy value (e.g. serialized "structural"/"traversal") to undefined on read.
export type SemanticQueryMode = "sink";
export type SemanticQueryScope = "attached-scene";

// Sink bounds are required fields on `SinkProducer`; defaults named once here to avoid drift
// between readers (previously each read site re-defaulted independently and disagreed).
export const DEFAULT_SINK_THRESHOLD01 = 0.35;
export const DEFAULT_SINK_LIMIT = 50;

// Seed limit for a text-authored sink, which scores the whole scene. This is the floor the
// descriptor path reads, not a hard cap; the runtime recomputes it as max(500, sceneNodeCount).
export const SINK_FANOUT_LIMIT = 500;

export interface SemanticQueryParams {
  queryText: string;
  threshold01: number;
  limit: number;
  scope: SemanticQueryScope;
  mode?: SemanticQueryMode;
  sinkId?: string;
  // Node-anchored sink: when set, scoring is local cosine against this anchor's cached vector
  // instead of a text embedding search; `queryText` is then only a display label.
  anchorNodeId?: string;
  // A "Group by meaning" sink: every group of its Dataset. It pulls only the notes nearest its own.
  noteGroups?: readonly NoteGroup[];
}

export interface SemanticQueryProjectStatus {
  sourceId: string;
  sourceName?: string;
  /** `waiting`: the source's meaning is not there yet (a pass is reading its notes), so nothing scored it. */
  status: "idle" | "fetching" | "ready" | "error" | "waiting";
  error?: string;
  /** The thrown error's `name` (e.g. "VectorThrottledError"), so the UI can classify without message matching. */
  errorName?: string;
}

export interface SemanticQueryResultRow {
  queryId: string;
  sourceId: string;
  sourceName?: string;
  nodeId: string;
  score: number;
  rank: number;
  inScene: boolean;
  passesThreshold: boolean;
  label?: string;
  type?: string | null;
  tags?: string[] | null;
}

export interface SemanticQueryResultEntry {
  descriptor: SemanticQueryDescriptor;
  enabled?: boolean;
  rows: SemanticQueryResultRow[];
  statuses: SemanticQueryProjectStatus[];
  updatedAt?: number;
}

// Connector-agnostic source tag: a sink fans out over all attached sources, each scored by its
// own connector's `semanticSearch` strategy.
export const SEMANTIC_QUERY_SOURCE = "semantic" as const;

export const semanticQueryDescriptor = (
  id: string,
  params: SemanticQueryParams
): SemanticQueryDescriptor => ({
  id,
  source: SEMANTIC_QUERY_SOURCE,
  params: { ...params },
});

export const readSemanticQueryParams = (
  descriptor: SemanticQueryDescriptor
): SemanticQueryParams | null => {
  if (descriptor.source !== SEMANTIC_QUERY_SOURCE) return null;
  const params = descriptor.params;
  const queryText = String(params.queryText ?? "").trim();
  const anchorNodeId =
    typeof params.anchorNodeId === "string" && params.anchorNodeId.trim()
      ? params.anchorNodeId.trim()
      : undefined;
  // A node-anchored sink scores locally with no query text, so the guard relaxes when present.
  if (!queryText && !anchorNodeId) return null;
  return {
    queryText,
    threshold01: clamp01(params.threshold01, 0.35),
    limit: toPositiveInt(params.limit, 500),
    scope: "attached-scene",
    mode: isSemanticMode(params.mode) ? params.mode : undefined,
    sinkId: typeof params.sinkId === "string" ? params.sinkId : undefined,
    ...(anchorNodeId ? { anchorNodeId } : {}),
    ...(Array.isArray(params.noteGroups) ? { noteGroups: params.noteGroups as NoteGroup[] } : {}),
  };
};

// Anchor-sink descriptor id convention: the anchor entity id is carried in the descriptor id
// itself, so anchor sinks flow through the existing semantic-query channel without a new
// NamedQuery producer field.
const ANCHOR_SINK_ID_PREFIX = "wikidata:anchor-sink:";

export const anchorSinkDescriptorId = (entityId: string): string =>
  `${ANCHOR_SINK_ID_PREFIX}${entityId}`;

/** The anchor entity id encoded in a descriptor id, or null if it isn't one. */
export const readAnchorEntityId = (id: string): string | null =>
  id.startsWith(ANCHOR_SINK_ID_PREFIX)
    ? id.slice(ANCHOR_SINK_ID_PREFIX.length) || null
    : null;

const DATASET_ANCHOR_SINK_ID_PREFIX = "imported:anchor-sink:";

/** The scene node ID already contains the Dataset ID and the original note path. */
export const datasetAnchorSinkDescriptorId = (nodeId: string): string =>
  `${DATASET_ANCHOR_SINK_ID_PREFIX}${nodeId}`;

// A "Group by meaning" sink is anchored the same way, but its id also carries how many groups its
// Dataset was sorted into: it never clashes with a sink the person put on the same note, and a new
// number always makes new sinks.
const GROUP_SINK_ID = /^imported:group-sink:(\d+):(.+)$/s;

export const groupSinkDescriptorId = (groupCount: number, nodeId: string): string =>
  `imported:group-sink:${groupCount}:${nodeId}`;

/** The note a vault sink is anchored on; `groupCount` only for a "Group by meaning" sink. */
export const readDatasetAnchorSinkId = (id: string) => {
  const grouped = GROUP_SINK_ID.exec(id);
  if (!grouped && !id.startsWith(DATASET_ANCHOR_SINK_ID_PREFIX)) return null;
  const nodeId = grouped ? grouped[2]! : id.slice(DATASET_ANCHOR_SINK_ID_PREFIX.length);
  const anchor = parseImportedSceneId(nodeId);
  if (!anchor) return null;
  return { datasetId: anchor.datasetId, nodeId, ...(grouped ? { groupCount: Number(grouped[1]) } : {}) };
};

const isSemanticMode = (value: unknown): value is SemanticQueryMode =>
  value === "sink";

const clamp01 = (value: unknown, fallback: number) => {
  const num = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return clamp(num, 0, 1);
};

const toPositiveInt = (value: unknown, fallback: number) => {
  const num = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.max(1, Math.floor(num));
};
