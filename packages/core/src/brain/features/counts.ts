import { isEntityActive } from "../../lib/graphAttrHelpers";
import type {
  SemanticLinkAttributes,
  SemanticNodeAttributes,
} from "../../semanticBrain.types";
import type { BrainCore, GraphEventHandler } from "../core/types";

export interface CountsSnapshot {
  nodeCountsByKind: Record<string, number>;
  linkCountsByKind: Record<string, number>;
  activeNodeCountsByKind: Record<string, number>;
  activeLinkCountsByKind: Record<string, number>;
}

export interface CountsFeatureAPI {
  getCounts: () => CountsSnapshot;
}

interface KindState {
  kind: string | null;
  active: boolean;
}

export function countsFeature<
  N extends SemanticNodeAttributes,
  L extends SemanticLinkAttributes
>(core: BrainCore<N, L>): CountsFeatureAPI {
  const nodeCountsByKind = new Map<string, number>();
  const activeNodeCountsByKind = new Map<string, number>();
  const linkCountsByKind = new Map<string, number>();
  const activeLinkCountsByKind = new Map<string, number>();

  const nodeState = new Map<string, KindState>();
  const edgeState = new Map<string, KindState>();

  const updateCount = (map: Map<string, number>, key: string | null, delta: number) => {
    if (!key || delta === 0) return;
    const nextValue = (map.get(key) ?? 0) + delta;
    if (nextValue <= 0) {
      map.delete(key);
    } else {
      map.set(key, nextValue);
    }
  };

  const applyNodeState = (nodeId: string, attributes: N) => {
    const nextKind = attributes.type ?? null;
    const nextActive = isEntityActive(attributes);

    const prev = nodeState.get(nodeId) ?? null;
    if (!prev) {
      updateCount(nodeCountsByKind, nextKind, 1);
      if (nextActive) updateCount(activeNodeCountsByKind, nextKind, 1);
      nodeState.set(nodeId, { kind: nextKind, active: nextActive });
      return;
    }

    if (prev.kind !== nextKind) {
      updateCount(nodeCountsByKind, prev.kind, -1);
      updateCount(nodeCountsByKind, nextKind, 1);
    }

    if (prev.active !== nextActive || prev.kind !== nextKind) {
      if (prev.active) updateCount(activeNodeCountsByKind, prev.kind, -1);
      if (nextActive) updateCount(activeNodeCountsByKind, nextKind, 1);
    }

    nodeState.set(nodeId, { kind: nextKind, active: nextActive });
  };

  const dropNodeState = (nodeId: string) => {
    const prev = nodeState.get(nodeId);
    if (!prev) return;
    updateCount(nodeCountsByKind, prev.kind, -1);
    if (prev.active) updateCount(activeNodeCountsByKind, prev.kind, -1);
    nodeState.delete(nodeId);
  };

  const applyEdgeState = (edgeKey: string, attributes: L) => {
    const nextKind = attributes.type ?? null;
    const nextActive = isEntityActive(attributes);

    const prev = edgeState.get(edgeKey) ?? null;
    if (!prev) {
      updateCount(linkCountsByKind, nextKind, 1);
      if (nextActive) updateCount(activeLinkCountsByKind, nextKind, 1);
      edgeState.set(edgeKey, { kind: nextKind, active: nextActive });
      return;
    }

    if (prev.kind !== nextKind) {
      updateCount(linkCountsByKind, prev.kind, -1);
      updateCount(linkCountsByKind, nextKind, 1);
    }

    if (prev.active !== nextActive || prev.kind !== nextKind) {
      if (prev.active) updateCount(activeLinkCountsByKind, prev.kind, -1);
      if (nextActive) updateCount(activeLinkCountsByKind, nextKind, 1);
    }

    edgeState.set(edgeKey, { kind: nextKind, active: nextActive });
  };

  const dropEdgeState = (edgeKey: string) => {
    const prev = edgeState.get(edgeKey);
    if (!prev) return;
    updateCount(linkCountsByKind, prev.kind, -1);
    if (prev.active) updateCount(activeLinkCountsByKind, prev.kind, -1);
    edgeState.delete(edgeKey);
  };

  const seedFromGraph = () => {
    nodeCountsByKind.clear();
    activeNodeCountsByKind.clear();
    linkCountsByKind.clear();
    activeLinkCountsByKind.clear();
    nodeState.clear();
    edgeState.clear();

    core.graph.forEachNode((nodeId, attributes) => {
      applyNodeState(nodeId, attributes);
    });
    core.graph.forEachEdge((edgeKey, attributes) => {
      applyEdgeState(edgeKey, attributes);
    });
  };

  seedFromGraph();

  const onNodeAdded: GraphEventHandler<N, L, "nodeAdded"> = (payload) => {
    applyNodeState(String(payload.key), payload.attributes);
  };

  const onNodeDropped: GraphEventHandler<N, L, "nodeDropped"> = (payload) => {
    dropNodeState(String(payload.key));
  };

  const onEdgeAdded: GraphEventHandler<N, L, "edgeAdded"> = (payload) => {
    applyEdgeState(String(payload.key), payload.attributes);
  };

  const onEdgeDropped: GraphEventHandler<N, L, "edgeDropped"> = (payload) => {
    dropEdgeState(String(payload.key));
  };

  const onNodeAttributesUpdated: GraphEventHandler<N, L, "nodeAttributesUpdated"> = (
    payload
  ) => {
    const attrs = core.graph.getNodeAttributes(String(payload.key));
    if (!attrs) return;
    applyNodeState(String(payload.key), attrs);
  };

  const onEdgeAttributesUpdated: GraphEventHandler<N, L, "edgeAttributesUpdated"> = (
    payload
  ) => {
    const attrs = core.graph.getEdgeAttributes(String(payload.key));
    if (!attrs) return;
    applyEdgeState(String(payload.key), attrs);
  };

  // Bulk paints emit one eachNode/EdgeAttributesUpdated with hints.attributes, never the
  // per-item events above. Rescan only when hints include "active" or "type" (the attrs
  // this feature tracks); other pure-paint bulk hints must early-return with zero iteration.
  const onEachNodeAttributesUpdated: GraphEventHandler<
    N,
    L,
    "eachNodeAttributesUpdated"
  > = (payload) => {
    const hinted = payload.hints?.attributes;
    const touchesCounts =
      !hinted || hinted.includes("active" as keyof N) || hinted.includes("type" as keyof N);
    if (!touchesCounts) return;

    core.graph.forEachNode((nodeId, attributes) => {
      applyNodeState(nodeId, attributes);
    });
  };

  const onEachEdgeAttributesUpdated: GraphEventHandler<
    N,
    L,
    "eachEdgeAttributesUpdated"
  > = (payload) => {
    const hinted = payload.hints?.attributes;
    const touchesCounts =
      !hinted || hinted.includes("active" as keyof L) || hinted.includes("type" as keyof L);
    if (!touchesCounts) return;

    core.graph.forEachEdge((edgeKey, attributes) => {
      applyEdgeState(edgeKey, attributes);
    });
  };

  const onCleared: GraphEventHandler<N, L, "cleared"> = () => {
    nodeCountsByKind.clear();
    activeNodeCountsByKind.clear();
    linkCountsByKind.clear();
    activeLinkCountsByKind.clear();
    nodeState.clear();
    edgeState.clear();
  };

  const onEdgesCleared: GraphEventHandler<N, L, "edgesCleared"> = () => {
    linkCountsByKind.clear();
    activeLinkCountsByKind.clear();
    edgeState.clear();
  };

  core.on("nodeAdded", onNodeAdded);
  core.on("nodeDropped", onNodeDropped);
  core.on("edgeAdded", onEdgeAdded);
  core.on("edgeDropped", onEdgeDropped);
  core.on("nodeAttributesUpdated", onNodeAttributesUpdated);
  core.on("edgeAttributesUpdated", onEdgeAttributesUpdated);
  core.on("eachNodeAttributesUpdated", onEachNodeAttributesUpdated);
  core.on("eachEdgeAttributesUpdated", onEachEdgeAttributesUpdated);
  core.on("cleared", onCleared);
  core.on("edgesCleared", onEdgesCleared);

  core.registerFeatureCleanup(() => {
    core.off("nodeAdded", onNodeAdded);
    core.off("nodeDropped", onNodeDropped);
    core.off("edgeAdded", onEdgeAdded);
    core.off("edgeDropped", onEdgeDropped);
    core.off("nodeAttributesUpdated", onNodeAttributesUpdated);
    core.off("edgeAttributesUpdated", onEdgeAttributesUpdated);
    core.off("eachNodeAttributesUpdated", onEachNodeAttributesUpdated);
    core.off("eachEdgeAttributesUpdated", onEachEdgeAttributesUpdated);
    core.off("cleared", onCleared);
    core.off("edgesCleared", onEdgesCleared);
  });

  return {
    getCounts: () => ({
      nodeCountsByKind: Object.fromEntries(nodeCountsByKind),
      linkCountsByKind: Object.fromEntries(linkCountsByKind),
      activeNodeCountsByKind: Object.fromEntries(activeNodeCountsByKind),
      activeLinkCountsByKind: Object.fromEntries(activeLinkCountsByKind),
    }),
  };
}
