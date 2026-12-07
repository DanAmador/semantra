import { unique } from "./identity";

import type { RawGraphPayload } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";


const mergeRunId = (existing: unknown, runId: string): string[] => {
  const current = Array.isArray(existing) ? existing.map(String) : existing ? [String(existing)] : [];
  return unique([...current, runId]);
};

export const applyWikidataProvenance = (payload: RawGraphPayload, runId: string): void => {
  const graphStore = useGraphStore.getState();
  const graph = graphStore.brain.graph;

  for (const node of payload.nodes) {
    if (node.id == null || !graph.hasNode(String(node.id))) continue;
    const attrs = graph.getNodeAttributes(String(node.id));
    if (!attrs) continue;
    graphStore.updateNodeAttributes(String(node.id), {
      properties: {
        ...(attrs.properties ?? {}),
        ...(node.properties ?? {}),
        provenanceRunIds: mergeRunId(attrs.properties?.provenanceRunIds, runId),
      },
    });
  }

  for (const link of payload.links) {
    const edges = graph.outEdges(String(link.source)) ?? [];
    const edgeKey = edges.find((key) => {
      const attrs = graph.getEdgeAttributes(key);
      return attrs?.target === link.target && attrs?.type === link.type;
    });
    if (!edgeKey) continue;
    const attrs = graph.getEdgeAttributes(edgeKey);
    if (!attrs) continue;
    graphStore.updateEdgeAttributes(edgeKey, {
      properties: {
        ...(attrs.properties ?? {}),
        ...(link.properties ?? {}),
        provenanceRunIds: mergeRunId(attrs.properties?.provenanceRunIds, runId),
      },
    });
  }
};

export const revertWikidataJob = (jobId: string): void => {
  const graphStore = useGraphStore.getState();
  const graph = graphStore.brain.graph;
  const dropEdges: string[] = [];
  const dropNodes: string[] = [];

  graph.forEachEdge((edgeKey, attrs) => {
    if (!attrs) return;
    const runs = Array.isArray(attrs.properties?.provenanceRunIds)
      ? attrs.properties.provenanceRunIds.map(String)
      : [];
    if (!runs.includes(jobId)) return;
    const remaining = runs.filter((run) => run !== jobId);
    if (remaining.length > 0) {
      graphStore.updateEdgeAttributes(edgeKey, {
        properties: { ...(attrs.properties ?? {}), provenanceRunIds: remaining },
      });
    } else {
      dropEdges.push(edgeKey);
    }
  });

  // Edges scheduled for removal — a node whose incident edges are NOT all in
  // this set is still connected to the rest of the graph (blueprint: an edge is
  // a reference to its endpoints), so it must survive the revert even once its
  // own provenance ref-count hits zero. Without this guard a node seeded/owned
  // only by the reverted run is deleted even though another run's edge still
  // connects it — the "removing an edge type deletes a still-connected node" bug.
  const dropEdgeSet = new Set(dropEdges);

  graph.forEachNode((nodeId, attrs) => {
    if (!attrs) return;
    const runs = Array.isArray(attrs.properties?.provenanceRunIds)
      ? attrs.properties.provenanceRunIds.map(String)
      : [];
    if (!runs.includes(jobId)) return;
    const remaining = runs.filter((run) => run !== jobId);
    if (remaining.length > 0) {
      graphStore.updateNodeAttributes(nodeId, {
        properties: { ...(attrs.properties ?? {}), provenanceRunIds: remaining },
      });
      return;
    }

    // Provenance exhausted for this run. Keep the node if a surviving edge (one
    // not being dropped by this revert) still connects it — strip the reverted
    // run's reference but leave the node in place.
    const stillConnected = graph
      .edges(nodeId)
      .some((edgeKey) => !dropEdgeSet.has(edgeKey));
    if (stillConnected) {
      graphStore.updateNodeAttributes(nodeId, {
        properties: { ...(attrs.properties ?? {}), provenanceRunIds: remaining },
      });
      return;
    }

    dropNodes.push(nodeId);
  });

  for (const edgeKey of dropEdges) {
    if (graph.hasEdge(edgeKey)) graphStore.brain.mutate.dropEdge(edgeKey);
  }
  for (const nodeId of dropNodes) {
    if (graph.hasNode(nodeId)) graphStore.brain.mutate.dropNode(nodeId);
  }

  useGraphStore.setState((state) => {
    const sourceIndex = new Map(state.sourceIndex);
    for (const ids of sourceIndex.values()) {
      for (const nodeId of dropNodes) ids.delete(nodeId);
    }
    const edgeSourceIndex = new Map(state.edgeSourceIndex);
    for (const edgeKeys of edgeSourceIndex.values()) {
      for (const edgeKey of dropEdges) edgeKeys.delete(edgeKey);
    }
    return { sourceIndex, edgeSourceIndex };
  });
};
