import { toast } from "sonner";

import { fetchCollectionGraph, fetchNeighbours, searchCollection } from "./api";
import { toRawPayload } from "./payload";

import type { RawGraphPayload } from "@/entities/brain/model/graphologyBrain";
import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import { useGraphStore } from "@/entities/brain/store";
import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import type { CommandCandidate } from "@/entities/query/command/text/queryTextTypes";
import { structuralCandidate } from "@/entities/query/command/text/structuralCandidate";
import { partitionPayloadIds } from "@/entities/query/lib/connectorSceneAdapter";
import { planFor, proposalForPlan, remoteHostForSource } from "@/entities/query/lib/remoteHost";
import { mergeSemanticProjectMatches } from "@/entities/query/lib/semanticQueryResults";
import type {
  ConnectorCapability,
  ConnectorDefinition,
  ConnectorNodeRuntimeContext,
  NodeContextActionContext,
  SourceTarget,
} from "@/entities/query/model/connector";
import {
  LOOKUP_LIMIT_DEFAULT,
  type RemoteOperation,
  type RemoteQueryPlan,
  type RemoteQueryResult,
} from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { errorMessage } from "@/shared/lib/errors";

/** Every node TrustGraph's graph projection makes carries its collection here (server `projectCollection`). */
export const TRUSTGRAPH_COLLECTION_PROPERTY = "trustgraphCollection";

const SEARCH_RESULT_LIMIT = 6;

/** This connector's id, for matching its own Queries. */
const TRUSTGRAPH_CONNECTOR_ID = "trustgraph" as const;

/**
 * The nodes the node's last "Expand neighbours" brought, or `undefined` when it was never expanded
 * (a depth-1 TrustGraph lookup on it that ran without error).
 */
const expandedNeighbourIds = (nodeId: string): string[] | undefined => {
  const store = useNamedQueryStore.getState();
  const query = store.queries.find(
    (q) =>
      q.producer.kind === "remote" &&
      q.producer.plan.connectorId === TRUSTGRAPH_CONNECTOR_ID &&
      q.producer.plan.operation.kind === "lookup" &&
      q.producer.plan.operation.entity.id === nodeId &&
      q.producer.plan.operation.depth >= 1,
  );
  const status = query ? store.status[query.handle] : undefined;
  if (!status || status.error) return undefined;
  return status.materializations?.flatMap((m) => m.payload.nodes.map((node) => String(node.id))) ?? [];
};

const collectionOf = (node: BrainNodeAttributes | undefined): string | undefined => {
  const value = node?.properties?.[TRUSTGRAPH_COLLECTION_PROPERTY];
  return typeof value === "string" && value.length > 0 ? value : undefined;
};

/** The rows' nodes out of the collection's graph, with the links among them. */
const payloadOfRows = (graph: RawGraphPayload, nodeIds: ReadonlySet<string>): RawGraphPayload => {
  const nodes = graph.nodes.filter((node) => nodeIds.has(String(node.id)));
  return {
    nodes,
    links: graph.links.filter((link) => nodeIds.has(String(link.source)) && nodeIds.has(String(link.target))),
  };
};

/**
 * The local TrustGraph, live (docs/plans/trustgraph-connector.md). A Dataset is a TrustGraph
 * collection, its id the collection's; every operation asks the server, which asks TrustGraph.
 * Nothing of the graph is kept between loads: with TrustGraph stopped, a load fails and says so.
 */
class TrustGraphConnector implements ConnectorDefinition {
  readonly id = TRUSTGRAPH_CONNECTOR_ID;
  readonly label = "TrustGraph";
  readonly materialization = "client-fetch" as const;
  readonly persistsToBackend = false;
  readonly defaultSceneEntry = "loadAll" as const;
  readonly capabilities = new Set([
    "load",
    "search",
    "expand",
    "semantic",
  ] as const) as ReadonlySet<ConnectorCapability>;

  /** Expanded when every neighbour TrustGraph has for the node is in the Scene; unknown counts as not. */
  readonly nodeExpand = {
    isExpanded: (node: BrainNodeAttributes, ctx?: ConnectorNodeRuntimeContext): boolean => {
      const collection = collectionOf(node);
      if (!collection) return true;
      const expanded = expandedNeighbourIds(String(node.id));
      if (!expanded) return false;
      const graph = ctx?.brain?.graph ?? useGraphStore.getState().brain.graph;
      return expanded.every((id) => graph.hasNode(id));
    },
    expand: (ctx: NodeContextActionContext): void => {
      void this.expandNode(ctx);
    },
  };

  ownsNode(node: BrainNodeAttributes): boolean {
    return collectionOf(node) !== undefined;
  }

  supportsRemoteOperation(operation: RemoteOperation["kind"]): boolean {
    return operation === "load" || operation === "lookup" || operation === "semantic";
  }

  /** Name search in the bound collection: each hit brings that entity into the Scene. */
  searchEntities = async ({
    query,
    signal,
    source,
  }: {
    query: string;
    signal: AbortSignal;
    source?: { sourceId: string; sourceName: string };
  }): Promise<CommandCandidate[]> => {
    if (!source || query.trim().length < 2) return [];
    const hits = await searchCollection(source.sourceId, { q: query, by: "name", limit: SEARCH_RESULT_LIMIT }, signal);
    return hits.map((hit) => {
      const entity = { id: hit.nodeId, label: hit.label, ...(hit.description ? { description: hit.description } : {}) };
      const plan: RemoteQueryPlan = {
        kind: "remote",
        connectorId: this.id,
        sourceId: source.sourceId,
        sourceName: source.sourceName,
        operation: { kind: "lookup", entity, depth: 0, direction: "both", limit: LOOKUP_LIMIT_DEFAULT },
      };
      const command: QueryCommand = {
        family: "remote",
        proposal: proposalForPlan(plan, `Bring ${hit.label} into the Scene from ${source.sourceName}.`),
      };
      return structuralCandidate({
        sourceText: query,
        variantId: `trustgraph-lookup:${hit.nodeId}`,
        label: hit.label,
        hint: hit.description ?? `From ${source.sourceName}`,
        commands: [command],
        chips: [{ kind: "source", label: source.sourceName }],
        confidence: 0.8,
      });
    });
  };

  /** Graph-embeddings search, for the semantic sink: raw per-node scores. */
  async semanticSearch(input: {
    target: SourceTarget;
    queryText: string;
    limit: number;
    signal?: AbortSignal;
  }): Promise<{ matches: { nodeId: string; score: number }[] }> {
    const hits = await searchCollection(
      input.target.sourceId,
      { q: input.queryText, by: "meaning", limit: input.limit },
      input.signal,
    );
    return { matches: hits.map((hit) => ({ nodeId: hit.nodeId, score: hit.score })) };
  }

  async executeRemoteQuery(plan: RemoteQueryPlan, options?: { signal?: AbortSignal }): Promise<RemoteQueryResult> {
    const operation = plan.operation;
    const descriptor = { id: plan.sourceId, plan };
    const collection = plan.sourceId;
    const result = (payload: RawGraphPayload): RemoteQueryResult => ({ descriptor, payload, ...partitionPayloadIds(payload) });
    const raw = toRawPayload;

    switch (operation.kind) {
      case "load":
        // A collection is read whole; a load narrowed to roots is for a Dataset that holds its graph.
        if (operation.within) throw new Error("This Dataset cannot load part of itself.");
        return result(raw(await fetchCollectionGraph(collection, options?.signal)));
      case "lookup":
        return result(
          raw(
            await fetchNeighbours(
              collection,
              { node: operation.entity.id, depth: operation.depth, direction: operation.direction, limit: operation.limit },
              options?.signal,
            ),
          ),
        );
      case "semantic": {
        const response = await this.semanticSearch({
          target: { sourceId: collection, connectorId: this.id, displayName: plan.sourceName, ref: {} },
          queryText: operation.text,
          limit: operation.limit,
          ...(options?.signal ? { signal: options.signal } : {}),
        });
        const graphData = raw(await fetchCollectionGraph(collection, options?.signal));
        const brain = useGraphStore.getState().brain;
        const { rows } = mergeSemanticProjectMatches({
          queryId: descriptor.id,
          threshold01: operation.threshold01,
          projects: [{ sourceId: collection, matches: response.matches, graphData }],
          scene: {
            hasNode: (nodeId) => brain.graph.hasNode(nodeId),
            getNodeAttributes: (nodeId) => (brain.graph.hasNode(nodeId) ? brain.graph.getNodeAttributes(nodeId) : undefined),
          },
        });
        const payload = payloadOfRows(
          graphData,
          new Set(rows.filter((row) => row.passesThreshold && !row.inScene).map((row) => row.nodeId)),
        );
        const inSceneIds = new Set(rows.filter((row) => row.passesThreshold && row.inScene).map((row) => row.nodeId));
        return { descriptor, payload, inSceneIds, materializableIds: partitionPayloadIds(payload).materializableIds };
      }
      case "path":
      case "match":
      case "expand":
        throw new Error(`TrustGraph does not answer "${operation.kind}" yet.`);
    }
  }

  /** The node menu's "Expand neighbours": one durable depth-1 lookup query. */
  private async expandNode(ctx: NodeContextActionContext): Promise<void> {
    const graph = useGraphStore.getState().brain.graph;
    const attrs = graph.hasNode(ctx.nodeId) ? (graph.getNodeAttributes(ctx.nodeId) as BrainNodeAttributes) : undefined;
    const collection = collectionOf(attrs) ?? ctx.sourceId;
    const source = collection ? useSceneDataSourceStore.getState().attachedSources.get(collection) : undefined;
    const host = source
      ? remoteHostForSource({ sourceId: source.sourceId, sourceName: source.sourceName, connectorId: this.id }, "lookup")
      : null;
    if (!source || !host) {
      toast.error("This node's TrustGraph Dataset is not in the Scene.");
      return;
    }
    const label = typeof attrs?.label === "string" ? attrs.label : ctx.nodeId;
    const proposal = proposalForPlan(
      planFor(host, { kind: "lookup", entity: { id: ctx.nodeId, label }, depth: 1, direction: "both", limit: LOOKUP_LIMIT_DEFAULT }),
      `Bring ${label} and its neighbors (1 hop) from ${source.sourceName}.`,
    );
    try {
      await runQueryCommand({ family: "remote", proposal }, { sourceId: source.sourceId });
    } catch (error) {
      toast.error(`Couldn't expand ${label}.`, { description: errorMessage(error, "Unknown error") });
    }
  }
}

export const trustgraphConnector = new TrustGraphConnector();
