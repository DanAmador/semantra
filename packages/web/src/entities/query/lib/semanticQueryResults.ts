import type { RawGraphPayload } from "@/entities/brain/model/graphologyBrain";
import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import type {
  SemanticQueryProjectStatus,
  SemanticQueryResultEntry,
  SemanticQueryResultRow,
} from "@/entities/query/model/semanticQuery";
import { readSemanticQueryParams } from "@/entities/query/model/semanticQuery";
import { semanticSinkQueryResultId } from "@/entities/query/model/sinkResultId";

export interface SemanticProjectMatchInput {
  sourceId: string;
  sourceName?: string;
  matches: { nodeId: string; score: number }[];
  graphData?: RawGraphPayload;
  status?: SemanticQueryProjectStatus["status"];
  error?: string;
  errorName?: string;
}

export interface SceneNodeLookup {
  hasNode: (nodeId: string) => boolean;
  getNodeAttributes?: (nodeId: string) =>
    | {
        label?: unknown;
        type?: unknown;
        tags?: unknown;
      }
    | undefined;
}

export const mergeSemanticProjectMatches = ({
  queryId,
  threshold01,
  projects,
  scene,
}: {
  queryId: string;
  threshold01: number;
  projects: SemanticProjectMatchInput[];
  scene: SceneNodeLookup;
}) => {
  const bestByProjectNode = new Map<string, SemanticQueryResultRow>();
  const statuses: SemanticQueryProjectStatus[] = [];

  for (const project of projects) {
    statuses.push({
      sourceId: project.sourceId,
      sourceName: project.sourceName,
      status: project.status ?? "ready",
      error: project.error,
      errorName: project.errorName,
    });
    // Prebuild an id→node map once per project; per-match graphData.nodes.find was
    // O(matches × nodes) and dominated merge cost at scene scale.
    const graphNodeById = new Map<string, RawGraphPayload["nodes"][number]>();
    if (project.graphData) {
      for (const gNode of project.graphData.nodes) {
        graphNodeById.set(String(gNode.id), gNode);
      }
    }
    for (const match of project.matches) {
      const key = `${project.sourceId}:${match.nodeId}`;
      const current = bestByProjectNode.get(key);
      if (current && current.score >= match.score) continue;
      const graphNode = graphNodeById.get(match.nodeId);
      const sceneAttrs = scene.getNodeAttributes?.(match.nodeId);
      bestByProjectNode.set(key, {
        queryId,
        sourceId: project.sourceId,
        sourceName: project.sourceName,
        nodeId: match.nodeId,
        score: match.score,
        rank: 0,
        inScene: scene.hasNode(match.nodeId),
        passesThreshold: match.score >= threshold01,
        label: readString(sceneAttrs?.label) ?? readString(graphNode?.label),
        type: readNullableString(sceneAttrs?.type) ?? readNullableString(graphNode?.type),
        tags: readStringArray(sceneAttrs?.tags) ?? readStringArray(graphNode?.tags),
      });
    }
  }

  const rows = [...bestByProjectNode.values()]
    .sort((a, b) => b.score - a.score || a.nodeId.localeCompare(b.nodeId))
    .map((row, index) => ({ ...row, rank: index + 1 }));

  return { rows, statuses };
};

export const influenceBySemanticQuery = (
  entries: Record<string, SemanticQueryResultEntry>
): Map<string, Map<string, number>> => {
  const byQuery = new Map<string, Map<string, number>>();
  for (const [queryId, entry] of Object.entries(entries)) {
    if (entry.enabled === false) continue;
    const influence = new Map<string, number>();
    for (const row of entry.rows) {
      if (!row.inScene || !row.passesThreshold) continue;
      const current = influence.get(row.nodeId) ?? 0;
      if (row.score > current) influence.set(row.nodeId, row.score);
    }
    byQuery.set(queryId, influence);
  }
  return byQuery;
};

export const remapScoreToInfluence = (
  score: number,
  threshold01: number,
  maxScore: number
) => {
  if (!Number.isFinite(score) || !Number.isFinite(threshold01)) return 0;
  if (score < threshold01) return 0;
  if (!Number.isFinite(maxScore) || maxScore <= threshold01) return 1;
  return Math.max(0, Math.min(1, (score - threshold01) / (maxScore - threshold01)));
};

/**
 * The membership join: a sink's rows that are in the current scene and pass the
 * score threshold. Lifted out of {@link influenceBySink} as a named, independently-tested step.
 */
export const sinkMembership = (
  entry: SemanticQueryResultEntry
): SemanticQueryResultRow[] =>
  entry.rows.filter((row) => row.inScene && row.passesThreshold);

export const influenceBySink = (
  entries: Record<string, SemanticQueryResultEntry>
): Map<string, Map<string, number>> => {
  const bySink = new Map<string, Map<string, number>>();
  for (const [queryId, entry] of Object.entries(entries)) {
    if (entry.enabled === false) continue;
    const params = readSemanticQueryParams(entry.descriptor);
    const sinkId = params?.sinkId ?? queryId;
    if (params?.mode !== "sink") continue;
    const influence = bySink.get(sinkId) ?? new Map<string, number>();

    // Scores come from the same unified registry record the algebra reads, so physics
    // and the algebra never read scores from different structures. Membership stays
    // row-driven; the row score is the fallback when no record exists.
    const record = queryResultRegistry.get(semanticSinkQueryResultId(sinkId));
    const scoreByNodeId =
      record?.kind === "generator" ? record.scoreByNodeId : undefined;
    const scoreFor = (row: SemanticQueryResultRow) =>
      scoreByNodeId?.get(row.nodeId) ?? row.score;

    const threshold01 = params.threshold01;
    const passingRows = sinkMembership(entry);
    const maxScore = passingRows.reduce(
      (max, row) => Math.max(max, scoreFor(row)),
      Number.NEGATIVE_INFINITY
    );

    for (const row of passingRows) {
      const next = remapScoreToInfluence(scoreFor(row), threshold01, maxScore);
      const current = influence.get(row.nodeId) ?? 0;
      if (next > current) influence.set(row.nodeId, next);
    }
    bySink.set(sinkId, influence);
  }
  return bySink;
};

/**
 * Physics-only twin of {@link influenceBySink}: every in-scene row gets a signed value
 * (positive = captured, negative = rejection depth) so one continuous radial law both
 * pulls members in and evicts rejected nodes, with the threshold as the rim isoline.
 */
export const signedInfluenceBySink = (
  entries: Record<string, SemanticQueryResultEntry>
): Map<string, Map<string, number>> => {
  const bySink = new Map<string, Map<string, number>>();
  for (const [queryId, entry] of Object.entries(entries)) {
    if (entry.enabled === false) continue;
    const params = readSemanticQueryParams(entry.descriptor);
    if (params?.mode !== "sink") continue;
    const sinkId = params.sinkId ?? queryId;
    const influence = bySink.get(sinkId) ?? new Map<string, number>();

    // Same registry-first score source as influenceBySink.
    const record = queryResultRegistry.get(semanticSinkQueryResultId(sinkId));
    const scoreByNodeId =
      record?.kind === "generator" ? record.scoreByNodeId : undefined;
    const scoreFor = (row: SemanticQueryResultRow) =>
      scoreByNodeId?.get(row.nodeId) ?? row.score;

    const threshold01 = params.threshold01;
    const inSceneRows = entry.rows.filter((row) => row.inScene);
    // Live score vs threshold, not the stamped passesThreshold flag, so a threshold
    // drag moves nodes across the rim without re-search.
    const passingRows = inSceneRows.filter((row) => scoreFor(row) >= threshold01);
    const maxScore = passingRows.reduce(
      (max, row) => Math.max(max, scoreFor(row)),
      Number.NEGATIVE_INFINITY
    );

    // Pass 1: positives, identical to influenceBySink; a member's positive value always wins.
    for (const row of passingRows) {
      const next = remapScoreToInfluence(scoreFor(row), threshold01, maxScore);
      const current = influence.get(row.nodeId) ?? 0;
      if (next > current) influence.set(row.nodeId, next);
    }
    // Pass 2: negatives, only for nodes with no positive membership. Magnitude is
    // absolute rejection depth, clamped to [0.05, 1] so 0 unambiguously means "unscored".
    for (const row of inSceneRows) {
      if (influence.has(row.nodeId)) continue;
      const score = scoreFor(row);
      if (score >= threshold01) continue;
      const depth = Math.min(
        1,
        Math.max(0.05, (threshold01 - score) / Math.max(threshold01, 1e-6))
      );
      const value = -depth;
      const current = influence.get(row.nodeId);
      if (current === undefined || value < current) influence.set(row.nodeId, value);
    }
    bySink.set(sinkId, influence);
  }
  return bySink;
};

const readString = (value: unknown) =>
  typeof value === "string" && value.trim() ? value : undefined;

const readNullableString = (value: unknown) =>
  typeof value === "string" && value.trim() ? value : value === null ? null : undefined;

const readStringArray = (value: unknown) =>
  Array.isArray(value) && value.every((item) => typeof item === "string")
    ? value
    : undefined;
