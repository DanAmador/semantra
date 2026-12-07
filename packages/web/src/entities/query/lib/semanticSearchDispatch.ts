import { connectorSupports } from "@/entities/query/lib/connectorRuntime";
import { connectorRegistry } from "@/entities/query/model/connector";
import type { SourceTarget } from "@/entities/query/model/connector";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";

/**
 * Sink fan-out dispatch seam: a sink names no source, so `useSemanticQueryRuntime`
 * fans it across every attached source with the `semantic` capability, each scoring
 * with its own embedding backend. Distinct from `executeRemoteQuery`, which runs one plan against one source.
 */
const makeSourceTarget = (
  sourceId: string,
  connectorIdHint?: SourceTarget["connectorId"]
): SourceTarget | null => {
  const binding = useSceneDataSourceStore.getState().attachedSources.get(sourceId);
  // The hint wins when known; the binding may be absent or mislabeled during
  // workspace restore, so fall back to it. Neither: no connector to search with.
  const connectorId = connectorIdHint ?? binding?.connectorId;
  if (!connectorId) return null;
  return {
    sourceId,
    connectorId,
    displayName: binding?.sourceName ?? "",
    ref: {},
  };
};

/**
 * Dispatches a semantic similarity search to the source's connector. Returns `null`
 * when the connector has no `semanticSearch`, so the caller skips it rather than erroring.
 */
export const executeSemanticSearch = async (
  sourceId: string,
  input: {
    queryText: string;
    limit: number;
    nodeIds?: string[];
    anchorNodeId?: string;
    signal?: AbortSignal;
  },
  connectorId?: SourceTarget["connectorId"]
): Promise<{ matches: { nodeId: string; score: number }[] } | null> => {
  const target = makeSourceTarget(sourceId, connectorId);
  if (!target) return null;
  const connector = connectorRegistry.get(target.connectorId);
  if (!connector?.semanticSearch || !connectorSupports(target.connectorId, "semantic")) {
    return null;
  }
  if (connector.storesMeaning && !connector.storesMeaning(sourceId)) return null;
  return connector.semanticSearch({ target, ...input });
};

/** Whether a source's resolved connector can run semantic search (the `"semantic"`
 *  capability). Lets callers filter sources before issuing a sink fan-out. */
export const sourceSupportsSemanticSearch = (
  sourceId: string,
  connectorId?: SourceTarget["connectorId"]
): boolean => {
  const target = makeSourceTarget(sourceId, connectorId);
  if (!target) return false;
  const connector = connectorRegistry.get(target.connectorId);
  return (
    Boolean(connector?.semanticSearch) &&
    connectorSupports(target.connectorId, "semantic") &&
    (connector?.storesMeaning?.(sourceId) ?? true)
  );
};
