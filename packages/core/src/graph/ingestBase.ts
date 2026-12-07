import type {
  IngestResult,
  LinkInput,
  NodeInput,
  SemanticLinkAttributes,
  SemanticNodeAttributes,
  SmartIngestOptions,
} from "../semanticBrain.types";
import { generateUUID } from "../uuid";

export interface ExistingEdge<L extends SemanticLinkAttributes> {
  edgeKey: string;
  edge: L;
}

export interface IngestBaseAdapter<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
> {
  forEachNode: (callback: (nodeId: string, attributes: N) => void) => void;
  forEachEdge: (callback: (edgeKey: string, attributes: L) => void) => void;
  hasNode: (nodeId: string) => boolean;
  hasEdge: (edgeKey: string) => boolean;
  getNodeAttributes: (nodeId: string) => N | undefined;
  getEdgeAttributes: (edgeKey: string) => L | undefined;
  outEdges: (nodeId: string) => string[];
  pickExistingNode: (
    label: string,
    type?: string | null,
    properties?: Record<string, unknown>,
    context?: SmartIngestOptions["context"]
  ) => Promise<string | null>;
  upsertNode: (nodeId: string, node: N, existing: N | null) => N;
  upsertEdge: (edgeKey: string, sourceId: string, targetId: string, link: L) => L;
  dropNode: (nodeId: string) => void;
  dropEdge: (edgeKey: string) => void;
  enqueuePurgatory?: (link: L) => void;
  processEdgePurgatory?: () => Promise<void>;
}

export interface RunIngestBaseArgs<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
> {
  payload: { nodes: NodeInput[]; links: LinkInput[] };
  options?: SmartIngestOptions;
  adapter: IngestBaseAdapter<N, L>;
}

export interface IngestBaseResult<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
> {
  result: IngestResult<N, L>;
  changed: boolean;
  removedElements: boolean;
}

export const mergeTags = (
  current?: string[],
  incoming?: string[] | null
): string[] => {
  const combined = [...(current ?? []), ...(incoming ?? [])];
  return Array.from(new Set(combined));
};

export const mergeProperties = (
  current?: Record<string, unknown>,
  incoming?: Record<string, unknown> | null
): Record<string, unknown> => ({ ...(current ?? {}), ...(incoming ?? {}) });

export const findExistingEdge = <L extends SemanticLinkAttributes>(
  adapter: Pick<IngestBaseAdapter<SemanticNodeAttributes, L>, "outEdges" | "getEdgeAttributes">,
  sourceId: string,
  targetId: string,
  type?: string | null
): ExistingEdge<L> | null => {
  const outgoing = adapter.outEdges(sourceId) ?? [];
  for (const edgeKey of outgoing) {
    const edge = adapter.getEdgeAttributes(edgeKey);
    if (!edge) continue;
    const matchesTarget = edge.target === targetId;
    const matchesType = !type || edge.type === type || !edge.type;
    if (matchesTarget && matchesType) {
      return { edgeKey, edge };
    }
  }
  return null;
};

export const runIngestBase = async <
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
>({
  payload,
  options,
  adapter,
}: RunIngestBaseArgs<N, L>): Promise<IngestBaseResult<N, L>> => {
  const result: IngestResult<N, L> = {
    nodes: [],
    links: [],
  };

  const resolvedNodes = new Map<string, N>();
  const previousNodeIds = new Set<string>();
  const previousEdgeKeys = new Set<string>();
  adapter.forEachNode((nodeId) => previousNodeIds.add(nodeId));
  adapter.forEachEdge((edgeKey) => previousEdgeKeys.add(edgeKey));

  let changed = false;
  let removedElements = false;

  for (const input of payload.nodes) {
    if (
      options?.ontology?.nodeTypes &&
      input.type &&
      !options.ontology.nodeTypes.includes(input.type)
    ) {
      console.warn(`Node type "${input.type}" is not in the ontology. Defaulting to 'unknown'.`);
    }

    const propertiesRecord = input.properties ?? {};

    let targetId = input.id ?? undefined;
    let existingId: string | null = null;

    // A node that brings its own id is that node: it merges only into the node with that id.
    // Finding an existing node by label is for id-less inputs (entities read out of text); for
    // an id'd one it would copy a same-named node's attributes onto it (CAD exports repeat part
    // names) and search the whole graph per node, which made a large import quadratic.
    if (targetId && adapter.hasNode(targetId)) {
      existingId = targetId;
    } else if (!targetId && input.label) {
      existingId = await adapter.pickExistingNode(
        input.label,
        input.type,
        propertiesRecord,
        options?.context
      );
      targetId = existingId ?? generateUUID();
    } else {
      if (!targetId) continue;
    }

    const existing = existingId ? adapter.getNodeAttributes(existingId) ?? null : null;

    const mergedNode = {
      id: targetId,
      label: input.label ?? existing?.label ?? targetId,
      type: input.type ?? existing?.type ?? undefined,
      tags: mergeTags(existing?.tags, input.tags ?? undefined),
      properties: mergeProperties(existing?.properties, propertiesRecord),
      active: true,
    } as N;

    const resultNode = adapter.upsertNode(mergedNode.id, mergedNode, existing);
    previousNodeIds.delete(mergedNode.id);
    changed = true;

    resolvedNodes.set(mergedNode.id, mergedNode);
    result.nodes.push({
      node: resultNode,
      status: existingId ? "merged" : "created",
    });
  }

  await adapter.processEdgePurgatory?.();

  const resolveEndpoint = async (ref: string): Promise<string | null> => {
    if (adapter.hasNode(ref)) return ref;
    if (resolvedNodes.has(ref)) return ref;

    for (const [id, node] of resolvedNodes.entries()) {
      if (node.label === ref) return id;
    }

    let foundId: string | null = null;
    adapter.forEachNode((id, attr) => {
      if (foundId) return;
      if (attr.label === ref) foundId = id;
    });
    if (foundId) return foundId;

    return await adapter.pickExistingNode(ref, undefined, undefined, options?.context);
  };

  for (const input of payload.links) {
    if (
      options?.ontology?.linkTypes &&
      input.type &&
      !options.ontology.linkTypes.includes(input.type)
    ) {
      console.warn(`Relationship type "${input.type}" is not in the ontology.`);
    }

    const linkId = input.id ?? generateUUID();
    const sourceId = await resolveEndpoint(String(input.source));
    const targetId = await resolveEndpoint(String(input.target));

    if (!sourceId || !targetId) {
      const purgatoryLink = {
        id: linkId,
        source: sourceId ?? input.source,
        target: targetId ?? input.target,
        type: input.type ?? undefined,
        tags: input.tags ?? undefined,
        properties: input.properties ?? {},
        reasoning: input.reasoning ?? undefined,
        active: true,
      } as L;

      adapter.enqueuePurgatory?.(purgatoryLink);
      result.links.push({ link: purgatoryLink, status: "purgatory" });
      continue;
    }

    const existingEdge = findExistingEdge(adapter, sourceId, targetId, input.type);
    if (existingEdge) {
      result.links.push({
        link: existingEdge.edge,
        status: "duplicate",
      });
      continue;
    }

    const link = {
      id: linkId,
      source: sourceId,
      target: targetId,
      type: input.type ?? undefined,
      tags: input.tags ?? undefined,
      properties: input.properties ?? {},
      reasoning: input.reasoning ?? undefined,
      active: true,
    } as L;

    const resultLink = adapter.upsertEdge(linkId, sourceId, targetId, link);
    previousEdgeKeys.delete(linkId);
    changed = true;

    result.links.push({
      link: resultLink,
      status: "created",
    });
  }

  if (options?.replace) {
    if (previousNodeIds.size > 0) {
      removedElements = true;
      previousNodeIds.forEach((nodeId) => {
        if (!adapter.hasNode(nodeId)) return;
        adapter.dropNode(nodeId);
      });
    }

    if (previousEdgeKeys.size > 0) {
      removedElements = true;
      previousEdgeKeys.forEach((edgeKey) => {
        if (!adapter.hasEdge(edgeKey)) return;
        adapter.dropEdge(edgeKey);
      });
    }
  }

  await adapter.processEdgePurgatory?.();

  return {
    result,
    changed,
    removedElements,
  };
};
