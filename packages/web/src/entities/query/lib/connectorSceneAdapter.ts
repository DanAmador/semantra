import type { NodeInput } from "@semantra/core";

import type { RawGraphPayload } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import type { ConnectorId } from "@/entities/query/model/connector";

/**
 * Shared helpers any `ConnectorDefinition.executeRemoteQuery` composes from when
 * turning connector-native results into a `StructuralQueryResult`; new connectors
 * should reuse these instead of re-implementing scene-payload bookkeeping.
 */

interface SourceLike {
  sourceId: string;
  sourceName: string;
  connectorId: ConnectorId;
}

/**
 * Resolves which attached source a connector-scoped command should target: the
 * active source if it matches, else the first attached source of that connector
 * type. With multiple matches and no active one, this picks arbitrarily (Map order, accepted limitation).
 */
export const resolveActiveOrFirstSourceForConnector = <T extends SourceLike>(
  activeSourceId: string | undefined,
  connectorId: ConnectorId,
  attachedSources: Map<string, T>
): T | undefined => {
  const active = activeSourceId ? attachedSources.get(activeSourceId) : undefined;
  if (active?.connectorId === connectorId) return active;
  return Array.from(attachedSources.values()).find((s) => s.connectorId === connectorId);
};

/** Splits a payload's node ids into ones already in the scene vs. new ones. */
export const partitionPayloadIds = (payload: RawGraphPayload) => {
  const brain = useGraphStore.getState().brain;
  const inSceneIds = new Set<string>();
  const materializableIds = new Set<string>();
  for (const node of payload.nodes) {
    if (node.id == null) continue;
    const id = String(node.id);
    if (brain.graph.hasNode(id)) inSceneIds.add(id);
    else materializableIds.add(id);
  }
  return { inSceneIds, materializableIds };
};

/**
 * Builds a scene node with the provenance/tag stamping every client-fetch connector
 * needs; connector-specific fields (e.g. wikidataId) layer on top via `extraProperties`.
 */
export const buildProvenancedNode = (input: {
  id: string;
  label: string;
  type?: string;
  sourceId: string;
  runId: string;
  extraProperties?: Record<string, unknown>;
}): NodeInput => ({
  id: input.id,
  label: input.label,
  type: input.type ?? undefined,
  tags: [input.sourceId],
  properties: {
    sourceId: input.sourceId,
    provenanceRunIds: [input.runId],
    ...input.extraProperties,
  },
});
