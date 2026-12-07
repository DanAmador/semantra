import {
  findExistingEdge,
  mergeProperties,
  mergeTags,
  runIngestBase,
} from "../../graph/ingestBase";
import { isEntityActive } from "../../lib/graphAttrHelpers";
import type {
  IngestResult,
  LinkInput,
  NodeInput,
  SemanticLinkAttributes,
  SemanticNodeAttributes,
  SmartIngestOptions,
} from "../../semanticBrain.types";
import type { BrainCore, GraphEventHandler } from "../core/types";
import type { BrainFeatureDeps } from "../featureDeps";

export interface IngestFeatureAPI<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
> {
  ingest: (
    payload: { nodes: NodeInput[]; links: LinkInput[] },
    options?: SmartIngestOptions
  ) => Promise<IngestResult<N, L>>;
  getIncomingEdgeWeight: (nodeId: string) => number;
  getNodeEdges: (nodeId: string, direction?: "out" | "in") => string[];
  mergeNodes: (keepId: string, mergeId: string) => void;
}

const NODE_MATCH_THRESHOLD = 12;

export function ingestFeature<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
>(core: BrainCore<N, L>, deps?: BrainFeatureDeps<N, L>): IngestFeatureAPI<N, L> {
  const incomingEdgeWeights = new Map<string, number>();

  const clearIncomingEdgeCaches = () => {
    incomingEdgeWeights.clear();
  };

  const onEdgeChange = () => {
    clearIncomingEdgeCaches();
  };

  const onEdgeAdded: GraphEventHandler<N, L, "edgeAdded"> = () => onEdgeChange();
  const onEdgeDropped: GraphEventHandler<N, L, "edgeDropped"> = () => onEdgeChange();
  const onNodeDropped: GraphEventHandler<N, L, "nodeDropped"> = () => onEdgeChange();
  const onEdgeAttributesUpdated: GraphEventHandler<N, L, "edgeAttributesUpdated"> = () =>
    onEdgeChange();
  const onCleared: GraphEventHandler<N, L, "cleared"> = () => onEdgeChange();

  core.on("edgeAdded", onEdgeAdded);
  core.on("edgeDropped", onEdgeDropped);
  core.on("nodeDropped", onNodeDropped);
  core.on("edgeAttributesUpdated", onEdgeAttributesUpdated);
  core.on("cleared", onCleared);
  core.registerFeatureCleanup(() => {
    core.off("edgeAdded", onEdgeAdded);
    core.off("edgeDropped", onEdgeDropped);
    core.off("nodeDropped", onNodeDropped);
    core.off("edgeAttributesUpdated", onEdgeAttributesUpdated);
    core.off("cleared", onCleared);
  });

  const pickExistingNode = async (
    label: string,
    type?: string | null,
    properties?: Record<string, unknown>,
    context?: {
      chunk?: string;
      coMentions?: string[];
    }
  ): Promise<string | null> => {
    const contextSearch = deps?.searchNodesWithContext;
    if (context && typeof contextSearch === "function") {
      try {
        const semanticResults = await contextSearch(
          label,
          {
            coMentions: context.coMentions,
            textChunk: context.chunk,
            type: type ?? undefined,
          },
          { limit: 5, minSimilarity: 0.85 }
        );

        if (semanticResults && semanticResults.length > 0) {
          const best = semanticResults[0];
          if (best.similarity >= 0.9) {
            return best.node.id;
          }
          const normalizedLabel = label.trim().toLowerCase();
          if (best.node.label?.trim().toLowerCase() === normalizedLabel) {
            return best.node.id;
          }
        }
      } catch {
        // fall through to fuzzy
      }
    }

    const searchNodes = deps?.searchNodes;

    if (!searchNodes) return null;

    const results = searchNodes(label, 8);
    const normalizedLabel = label.trim().toLowerCase();

    for (const result of results) {
      const attr = result.attributes;
      if (!attr) continue;
      const candidateType = attr.type ?? null;
      const labelMatch =
        result.label?.trim().toLowerCase() === normalizedLabel ||
        (result.score ?? Number.POSITIVE_INFINITY) <= NODE_MATCH_THRESHOLD;
      const typeCompatible =
        !type ||
        !candidateType ||
        candidateType === type ||
        candidateType === type?.toString();

      if (!labelMatch || !typeCompatible) continue;

      if (!properties || Object.keys(properties).length === 0) {
        return result.id;
      }

      const props = attr.properties ?? {};
      const sharedKeys = Object.keys(properties).filter(
        (key) =>
          props[key] !== undefined &&
          String(props[key]).toLowerCase() ===
            String(properties[key]).toLowerCase()
      );
      if (sharedKeys.length > 0) {
        return result.id;
      }
    }

    return null;
  };

  const getIncomingEdgeWeight = (nodeId: string): number => {
    if (!core.graph.hasNode(nodeId)) {
      return 0;
    }

    if (incomingEdgeWeights.has(nodeId)) {
      return incomingEdgeWeights.get(nodeId)!;
    }

    let totalWeight = 0;
    const incomingEdges = core.graph.inEdges(nodeId) ?? [];
    for (const edgeKey of incomingEdges) {
      const attributes = core.graph.getEdgeAttributes(edgeKey) as L | undefined;
      if (!attributes) continue;
      const isActive = isEntityActive(attributes);
      if (!isActive) continue;
      const weight = (attributes.weight as number | undefined) ?? 1;
      totalWeight += weight;
    }

    incomingEdgeWeights.set(nodeId, totalWeight);
    return totalWeight;
  };

  const getNodeEdges = (nodeId: string, direction?: "out" | "in"): string[] => {
    if (!core.graph.hasNode(nodeId)) {
      return [];
    }

    if (!direction) {
      return [...core.graph.outEdges(nodeId), ...core.graph.inEdges(nodeId)].filter(
        (edgeKey) => core.graph.hasEdge(edgeKey)
      );
    }

    return (direction === "out" ? core.graph.outEdges(nodeId) : core.graph.inEdges(nodeId)).filter(
      (edgeKey) => core.graph.hasEdge(edgeKey)
    );
  };

  const mergeNodes = (keepId: string, mergeId: string) => {
    if (!core.graph.hasNode(keepId) || !core.graph.hasNode(mergeId)) {
      return;
    }

    const keepAttributes = core.graph.getNodeAttributes(keepId) as N;
    const mergeAttributes = core.graph.getNodeAttributes(mergeId) as N;

    const mergedProperties = mergeProperties(keepAttributes.properties, mergeAttributes.properties);
    const mergedTags = mergeTags(keepAttributes.tags, mergeAttributes.tags);

    core.mutate.updateNode(keepId, {
      properties: mergedProperties,
      tags: mergedTags,
    } as Partial<N>);

    const edgesToMove = core.graph.edges(mergeId) ?? [];
    for (const edgeKey of edgesToMove) {
      const edgeAttrs = core.graph.getEdgeAttributes(edgeKey) as L | undefined;
      if (!edgeAttrs) continue;

      const [source, target] = core.graph.extremities(edgeKey);
      const isSource = source === mergeId;
      const otherNode = isSource ? target : source;

      if (otherNode === keepId) {
        core.mutate.dropEdge(edgeKey);
        continue;
      }

      const newSource = isSource ? keepId : source;
      const newTarget = isSource ? target : keepId;

      const existingEdge = findExistingEdge(
        {
          outEdges: core.graph.outEdges,
          getEdgeAttributes: core.graph.getEdgeAttributes,
        },
        newSource,
        newTarget,
        edgeAttrs.type ?? null
      );
      if (existingEdge) {
        core.mutate.dropEdge(edgeKey);
        continue;
      }

      const newAttributes = { ...edgeAttrs, source: newSource, target: newTarget } as L;
      core.mutate.dropEdge(edgeKey);
      core.mutate.addEdge(edgeKey, newSource, newTarget, newAttributes);
    }

    core.mutate.dropNode(mergeId);
    clearIncomingEdgeCaches();
  };

  const ingest = async (
    payload: { nodes: NodeInput[]; links: LinkInput[] },
    options?: SmartIngestOptions
  ): Promise<IngestResult<N, L>> => {
    const processEdgePurgatory = deps?.processEdgePurgatory;
    const { result, changed, removedElements } = await runIngestBase<N, L>({
      payload,
      options,
      adapter: {
        forEachNode: core.graph.forEachNode,
        forEachEdge: core.graph.forEachEdge,
        hasNode: core.graph.hasNode,
        hasEdge: core.graph.hasEdge,
        getNodeAttributes: core.graph.getNodeAttributes,
        getEdgeAttributes: core.graph.getEdgeAttributes,
        outEdges: core.graph.outEdges,
        pickExistingNode,
        upsertNode: (nodeId, node) => {
          core.mutate.upsertNode(nodeId, node);
          return core.graph.getNodeAttributes(nodeId) ?? node;
        },
        upsertEdge: (edgeKey, sourceId, targetId, link) => {
          core.mutate.upsertEdge(edgeKey, sourceId, targetId, link);
          return link;
        },
        dropNode: core.mutate.dropNode,
        dropEdge: core.mutate.dropEdge,
        enqueuePurgatory: deps?.enqueuePurgatory,
        processEdgePurgatory:
          typeof processEdgePurgatory === "function" ? processEdgePurgatory : undefined,
      },
    });

    if (changed || removedElements) {
      clearIncomingEdgeCaches();
    }

    return result;
  };

  return {
    ingest,
    getIncomingEdgeWeight,
    getNodeEdges,
    mergeNodes,
  };
}
