import type {
  SemanticLinkAttributes,
  SemanticNodeAttributes,
} from "../../semanticBrain.types";
import type { BrainFeatureDeps } from "../featureDeps";

export type AttributeUpdatePayload<ItemAttributes> =
  | {
      type: "set" | "remove";
      key: string;
      attributes: ItemAttributes;
      name: keyof ItemAttributes;
    }
  | {
      type: "replace" | "update";
      key: string;
      attributes: ItemAttributes;
    }
  | {
      type: "merge";
      key: string;
      attributes: ItemAttributes;
      data: ItemAttributes;
    };

export interface GraphEvents<
  NodeAttributes,
  EdgeAttributes,
  GraphAttributes = Record<string, unknown>
> {
  nodeAdded: (payload: { key: string; attributes: NodeAttributes }) => void;
  edgeAdded: (payload: {
    key: string;
    source: string;
    target: string;
    attributes: EdgeAttributes;
    undirected: boolean;
  }) => void;
  nodeDropped: (payload: { key: string; attributes: NodeAttributes }) => void;
  edgeDropped: (payload: {
    key: string;
    source: string;
    target: string;
    attributes: EdgeAttributes;
    undirected: boolean;
  }) => void;
  cleared: () => void;
  edgesCleared: () => void;
  attributesUpdated: (payload: Omit<AttributeUpdatePayload<GraphAttributes>, "key">) => void;
  nodeAttributesUpdated: (payload: AttributeUpdatePayload<NodeAttributes>) => void;
  edgeAttributesUpdated: (payload: AttributeUpdatePayload<EdgeAttributes>) => void;
  eachNodeAttributesUpdated: (payload: { hints: { attributes?: Array<keyof NodeAttributes> } }) => void;
  eachEdgeAttributesUpdated: (payload: { hints: { attributes?: Array<keyof EdgeAttributes> } }) => void;
}

export type GraphEvent<N extends SemanticNodeAttributes, L extends SemanticLinkAttributes> =
  keyof GraphEvents<N, L>;

export type GraphEventHandler<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes,
  T extends GraphEvent<N, L>
> = GraphEvents<N, L>[T];

export interface GraphFacade<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
> {
  readonly order: number;
  readonly size: number;

  forEachNode: (callback: (nodeId: string, attributes: N) => void) => void;
  forEachEdge: (
    callback: (edgeKey: string, attributes: L, source: string, target: string) => void
  ) => void;

  hasNode: (nodeId: string) => boolean;
  hasEdge: (edgeKey: string) => boolean;

  getNodeAttributes: (nodeId: string) => N | undefined;
  getEdgeAttributes: (edgeKey: string) => L | undefined;

  getNodeAttribute: <K extends keyof N>(nodeId: string, key: K) => N[K] | undefined;
  getEdgeAttribute: <K extends keyof L>(edgeKey: string, key: K) => L[K] | undefined;

  setNodeAttribute: <K extends keyof N>(nodeId: string, key: K, value: N[K]) => void;
  setEdgeAttribute: <K extends keyof L>(edgeKey: string, key: K, value: L[K]) => void;

  inEdges: (nodeId: string) => string[];
  outEdges: (nodeId: string) => string[];
  edges: (nodeId?: string) => string[];

  extremities: (edgeKey: string) => [string, string];

  source: (edgeKey: string) => string;
  target: (edgeKey: string) => string;
  neighbors: (nodeId: string) => string[];
  inNeighbors: (nodeId: string) => string[];
  outNeighbors: (nodeId: string) => string[];
}

/** Write-path failure contracts: addNode/addEdge throw on a duplicate key or missing endpoint; updateNode/updateEdge/dropNode/dropEdge no-op silently if absent; upsertNode/upsertEdge never throw, merging into an existing target instead. */
export interface BrainMutateAPI<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
> {
  addNode: (id: string, attrs: N) => void;
  updateNode: (id: string, partial: Partial<N>) => void;
  updateNodeAttribute: <K extends keyof N>(id: string, key: K, value: N[K]) => void;
  dropNode: (id: string) => void;

  addEdge: (id: string, source: string, target: string, attrs: L) => void;
  updateEdge: (id: string, partial: Partial<L>) => void;
  updateEdgeAttribute: <K extends keyof L>(id: string, key: K, value: L[K]) => void;
  dropEdge: (id: string) => void;

  /** Ensure a node exists: fires `nodeAdded` if new, else merges (emitting `merge`) into the existing node. Never throws. */
  upsertNode: (id: string, attrs: N) => { created: boolean };
  /** Ensure an edge exists: fires `edgeAdded` if new, else merges into the existing edge. Never throws; returns `{ error: "missing-endpoint" }` without mutating if an endpoint is absent. */
  upsertEdge: (
    id: string,
    source: string,
    target: string,
    attrs: L
  ) => { created: boolean } | { error: "missing-endpoint" };

  /** Bulk node paint in one graphology pass: updater runs for every node, return the same `attrs` ref for unchanged nodes and a new object only when changed. Emits one `eachNodeAttributesUpdated` with `hints.attributes`. */
  updateEachNode: (updater: (id: string, attrs: N) => N, hints: { attributes: (keyof N)[] }) => void;
  /** Bulk edge paint, same same-ref-for-unchanged contract as `updateEachNode`; emits one `eachEdgeAttributesUpdated`. */
  updateEachEdge: (updater: (id: string, attrs: L) => L, hints: { attributes: (keyof L)[] }) => void;

  /** Drops all nodes/edges and emits `cleared`, the scene-reset hook every per-scene cache subscribes to; bumps `version`/`topologyVersion`. */
  clear: () => void;
}

export interface BrainCore<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
> {
  readonly graph: GraphFacade<N, L>;
  /** Raw graphology handle for ecosystem algorithms (e.g. graphology-metrics); core-features only, deliberately absent from `BrainBaseAPI`. Never expose via a feature API or re-export from `packages/core/index.ts`. */
  readonly algorithmGraph: import("graphology").default<N, L>;
  readonly version: number;
  readonly topologyVersion: number;
  mutate: BrainMutateAPI<N, L>;
  on: <T extends GraphEvent<N, L>>(event: T, handler: GraphEventHandler<N, L, T>) => void;
  off: <T extends GraphEvent<N, L>>(event: T, handler: GraphEventHandler<N, L, T>) => void;
  registerFeatureCleanup: (cleanup: () => void) => void;
  destroy: () => void;
}

export type BrainFeature<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes,
  API extends object
> = (core: BrainCore<N, L>, deps?: BrainFeatureDeps<N, L>) => API;

export interface BrainBaseAPI<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
> {
  readonly graph: GraphFacade<N, L>;
  readonly version: number;
  readonly topologyVersion: number;
  mutate: BrainMutateAPI<N, L>;
  on: <T extends GraphEvent<N, L>>(event: T, handler: GraphEventHandler<N, L, T>) => void;
  off: <T extends GraphEvent<N, L>>(event: T, handler: GraphEventHandler<N, L, T>) => void;
  destroy: () => void;
}
