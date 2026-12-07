import type Graph from "graphology";

import type {
  SemanticLinkAttributes,
  SemanticNodeAttributes,
} from "../../semanticBrain.types";

import type { BrainMutateAPI, GraphFacade } from "./types";

export function createGraphFacade<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
>(
  graph: Graph<N, L>,
  mutate: BrainMutateAPI<N, L>
): GraphFacade<N, L> {
  return {
    get order() {
      return graph.order;
    },
    get size() {
      return graph.size;
    },
    forEachNode: (callback) => {
      graph.forEachNode((nodeId, attributes) => {
        callback(String(nodeId), attributes as N);
      });
    },
    forEachEdge: (callback) => {
      graph.forEachEdge((edgeKey, attributes, source, target) => {
        callback(String(edgeKey), attributes as L, String(source), String(target));
      });
    },
    hasNode: (nodeId) => graph.hasNode(nodeId),
    hasEdge: (edgeKey) => graph.hasEdge(edgeKey),
    getNodeAttributes: (nodeId) =>
      graph.hasNode(nodeId) ? (graph.getNodeAttributes(nodeId) as N) : undefined,
    getEdgeAttributes: (edgeKey) =>
      graph.hasEdge(edgeKey) ? (graph.getEdgeAttributes(edgeKey) as L) : undefined,
    getNodeAttribute: (nodeId, key) =>
      graph.hasNode(nodeId)
        ? (graph.getNodeAttribute(nodeId, key as keyof N) as N[typeof key])
        : undefined,
    getEdgeAttribute: (edgeKey, key) =>
      graph.hasEdge(edgeKey)
        ? (graph.getEdgeAttribute(edgeKey, key as keyof L) as L[typeof key])
        : undefined,
    setNodeAttribute: (nodeId, key, value) => {
      mutate.updateNodeAttribute(nodeId, key, value);
    },
    setEdgeAttribute: (edgeKey, key, value) => {
      mutate.updateEdgeAttribute(edgeKey, key, value);
    },
    inEdges: (nodeId) => (graph.hasNode(nodeId) ? graph.inEdges(nodeId) ?? [] : []),
    outEdges: (nodeId) => (graph.hasNode(nodeId) ? graph.outEdges(nodeId) ?? [] : []),
    edges: (nodeId) =>
      nodeId ? (graph.hasNode(nodeId) ? graph.edges(nodeId) ?? [] : []) : graph.edges() ?? [],
    extremities: (edgeKey) => graph.extremities(edgeKey) as [string, string],
    source: (edgeKey) => String(graph.source(edgeKey)),
    target: (edgeKey) => String(graph.target(edgeKey)),
    neighbors: (nodeId) => (graph.hasNode(nodeId) ? graph.neighbors(nodeId).map(String) ?? [] : []),
    inNeighbors: (nodeId) => (graph.hasNode(nodeId) ? graph.inNeighbors(nodeId).map(String) ?? [] : []),
    outNeighbors: (nodeId) => (graph.hasNode(nodeId) ? graph.outNeighbors(nodeId).map(String) ?? [] : []),
  };
}
