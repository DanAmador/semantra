import type {
  BrainNodeAttributes,
  GraphologyBrain,
} from "@/entities/brain/model/graphologyBrain";
import {
  connectorRegistry,
  type ConnectorCapability,
  type ConnectorDefinition,
  type ConnectorId,
  sceneEntryOf,
} from "@/entities/query/model/connector";
import type {
  NamedQuery,
  NamedQueryStatus,
} from "@/entities/query/model/namedQuery";

interface RuntimeSourceLike {
  sourceId: string;
  connectorId: ConnectorId;
}

export interface ConnectorRuntimeNodeState {
  nodeId: string;
  label?: string;
  sourceId?: string;
  isCollapsed: boolean;
  remoteExpansionLoaded?: boolean;
}

export interface ConnectorRuntimeSnapshot {
  connectorId: ConnectorId;
  label: string;
  attachedSourceIds: string[];
  nodeCount: number;
  collapsedNodeCount: number;
  materializedQueryCount: number;
  remoteExpandableNodeCount: number;
  remoteExpandedNodeCount: number;
  nodes: ConnectorRuntimeNodeState[];
}

export interface ConnectorRuntimeDerivationInput {
  connector: ConnectorDefinition;
  brain: GraphologyBrain;
  attachedSources?: Map<string, RuntimeSourceLike>;
  queries?: NamedQuery[];
  status?: Record<string, NamedQueryStatus>;
}

export const connectorSupports = (
  connectorId: ConnectorId | undefined,
  capability: ConnectorCapability,
  options: { whenConnectorIdMissing?: boolean } = {},
): boolean => {
  if (!connectorId) return options.whenConnectorIdMissing ?? false;
  return connectorRegistry.get(connectorId)?.capabilities.has(capability) ?? false;
};

/**
 * True when a source's data is read in the browser (a live client fetch, or a file the
 * user imported): there is no server-side graph to wait for, so attaching marks it loaded.
 * Every registered connector reads in the browser.
 */
export const connectorUsesClientFetch = (
  connectorId: ConnectorId | undefined,
): boolean => {
  if (!connectorId) return false;
  return connectorRegistry.get(connectorId) !== undefined;
};

export const connectorDefaultSceneEntry = (
  connectorId: ConnectorId | undefined,
): ConnectorDefinition["defaultSceneEntry"] | undefined => {
  if (!connectorId) return undefined;
  return connectorRegistry.get(connectorId)?.defaultSceneEntry;
};

/**
 * Whether a source enters the Scene drawn whole. With `sourceId`, that source's own entry (#263): a
 * big file opens on its top level, so a restore with nothing saved does not draw it whole.
 */
export const connectorShouldLoadAllOnSceneEntry = (
  connectorId: ConnectorId | undefined,
  sourceId?: string,
): boolean => {
  if (!connectorId) return false;
  const connector = connectorRegistry.get(connectorId);
  if (!connector) return false;
  return (sourceId === undefined ? connector.defaultSceneEntry : sceneEntryOf(connector, sourceId).kind) === "loadAll";
};

const nodeSourceId = (attrs: BrainNodeAttributes): string | undefined => {
  const propertySourceId = attrs.properties?.sourceId;
  if (typeof propertySourceId === "string" && propertySourceId.length > 0) {
    return propertySourceId;
  }
  return attrs.sourceId;
};

const runtimeNodeBelongsToSource = (
  node: Pick<ConnectorRuntimeNodeState, "sourceId">,
  sourceId: string,
): boolean => node.sourceId === sourceId || Boolean(node.sourceId?.startsWith(`${sourceId}:`));

export const connectorRuntimeSourceNodeCount = (
  runtime: ConnectorRuntimeSnapshot | null | undefined,
  sourceId: string,
): number => runtime?.nodes.filter((node) => runtimeNodeBelongsToSource(node, sourceId)).length ?? 0;

export const connectorForNode = (
  brain: GraphologyBrain,
  nodeId: string,
): ConnectorDefinition | undefined => {
  const graph = brain.graph;
  if (!graph.hasNode(nodeId)) return undefined;
  return connectorRegistry.forConnector(graph.getNodeAttributes(nodeId) as BrainNodeAttributes);
};

export const isConnectorNodeExpansionLoaded = (
  brain: GraphologyBrain,
  nodeId: string,
): boolean => {
  const graph = brain.graph;
  if (!graph.hasNode(nodeId)) return false;
  const attrs = graph.getNodeAttributes(nodeId) as BrainNodeAttributes;
  const connector = connectorRegistry.forConnector(attrs);
  return connector?.nodeExpand ? connector.nodeExpand.isExpanded(attrs, { brain }) : true;
};

export const deriveConnectorRuntimeSnapshot = ({
  connector,
  brain,
  attachedSources,
  queries = [],
  status = {},
}: ConnectorRuntimeDerivationInput): ConnectorRuntimeSnapshot => {
  const attachedSourceIds = attachedSources
    ? Array.from(attachedSources.values())
        .filter((source) => source.connectorId === connector.id)
        .map((source) => source.sourceId)
    : [];

  const nodes: ConnectorRuntimeNodeState[] = [];
  brain.graph.forEachNode((nodeId, attrs) => {
    const nodeAttrs = attrs as BrainNodeAttributes;
    if (connectorRegistry.forConnector(nodeAttrs)?.id !== connector.id) return;

    const remoteExpansionLoaded = connector.nodeExpand
      ? connector.nodeExpand.isExpanded(nodeAttrs, { brain })
      : undefined;

    nodes.push({
      nodeId: String(nodeId),
      label: typeof nodeAttrs.label === "string" ? nodeAttrs.label : undefined,
      sourceId: nodeSourceId(nodeAttrs),
      isCollapsed: Boolean(nodeAttrs.isCollapsed),
      remoteExpansionLoaded,
    });
  });

  const materializedQueryCount = queries.filter((query) => {
    if (query.producer.kind !== "remote") return false;
    if (query.producer.plan.connectorId !== connector.id) return false;
    return (status[query.handle]?.materializations?.length ?? 0) > 0;
  }).length;

  const remoteExpandableNodeCount = connector.nodeExpand ? nodes.length : 0;
  const remoteExpandedNodeCount = nodes.filter((node) => node.remoteExpansionLoaded).length;

  return {
    connectorId: connector.id,
    label: connector.label,
    attachedSourceIds,
    nodeCount: nodes.length,
    collapsedNodeCount: nodes.filter((node) => node.isCollapsed).length,
    materializedQueryCount,
    remoteExpandableNodeCount,
    remoteExpandedNodeCount,
    nodes,
  };
};
