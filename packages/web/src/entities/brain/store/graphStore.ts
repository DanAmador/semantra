import type { GraphInputPayload, LinkInput, NodeInput } from "@semantra/core";
import type { MutableRefObject } from "react";
import type { Box3, InstancedMesh } from "three";
import { create } from "zustand";

import {
  createGraphologyBrain,
  type GraphologyBrain,
  type BrainNodeAttributes,
  type BrainLinkAttributes,
} from "../model/graphologyBrain";

import {
  extractOntologyKindsFromPayload,
  mergeOntologyKinds,
} from "@/entities/ontology/model/graphTaxonomy";
import { useOntologySchemaStore } from "@/entities/ontology/store/ontologySchemaStore";

export interface GraphStoreState {
  brain: GraphologyBrain;
  meshRef: MutableRefObject<InstancedMesh | null>;
  sourceIndex: Map<string, Set<string>>;
  /** Edge keys claimed by each structural source bucket. */
  edgeSourceIndex: Map<string, Set<string>>;
  // Bumped to force a full projection reconcile (as on mount), because a workspace import can
  // race the incremental graphology-event sync and leave ingested nodes unrendered until reload.
  resyncEpoch: number;
  setMeshRef: (ref: MutableRefObject<InstancedMesh | null>) => void;
  /** Request a full projection reconcile (see {@link resyncEpoch}). */
  requestResync: () => void;
  getGraphBBox: (
    nodePredicate?: (nodeId: string, attributes: BrainNodeAttributes) => boolean
  ) => Box3 | null;
  ingest: (
    payload: GraphInputPayload<NodeInput, LinkInput>,
    options?: { replace?: boolean; sourceId?: string }
  ) => Promise<void>;
  // Clears the shared brain (fires `cleared`, resetting all feature-local state) and
  // sourceIndex. The brain INSTANCE stays stable so the WeakMap dispatcher keeps its refs.
  resetScene: () => void;
  removeSource: (sourceId: string) => void;
  /** Drop specific nodes (and their incident edges) and prune them from sourceIndex. */
  removeNodes: (nodeIds: string[]) => void;
  updateNodeAttributes: (
    nodeId: string,
    attributes: Partial<BrainNodeAttributes>
  ) => void;
  updateEdgeAttributes: (
    edgeKey: string,
    attributes: Partial<BrainLinkAttributes>
  ) => void;
}

const brain = createGraphologyBrain();

const sharedMeshRef: MutableRefObject<InstancedMesh | null> = {
  current: null,
};

export const useGraphStore = create<GraphStoreState>((set, get) => ({
  brain,
  meshRef: sharedMeshRef,
  sourceIndex: new Map(),
  edgeSourceIndex: new Map(),
  resyncEpoch: 0,
  setMeshRef: (ref) => {
    sharedMeshRef.current = ref.current;
  },
  requestResync: () => set((state) => ({ resyncEpoch: state.resyncEpoch + 1 })),
  getGraphBBox: (nodePredicate) => {
    return get().brain.getGraphBBox(nodePredicate);
  },
  resetScene: () => {
    get().brain.mutate.clear();
    set({ sourceIndex: new Map(), edgeSourceIndex: new Map() });
  },
  ingest: async (payload, options) => {
    const sourceId = options?.sourceId;
    const replace = options?.replace;

    if (replace) {
      // Route through resetScene so mutate.clear() fires once, resetting every feature's
      // per-scene state, not just sourceIndex. Ingest below then runs on an empty graph.
      get().resetScene();
    }

    const discoveredKinds = extractOntologyKindsFromPayload(payload);
    const ontologySchemaStore = useOntologySchemaStore.getState();
    const mergedNodeKinds = mergeOntologyKinds(
      Array.from(ontologySchemaStore.nodeTags),
      discoveredKinds.nodeKinds
    );
    const mergedLinkKinds = mergeOntologyKinds(
      Array.from(ontologySchemaStore.linkTags),
      discoveredKinds.linkKinds
    );

    ontologySchemaStore.setNodeTags(mergedNodeKinds);
    ontologySchemaStore.setLinkTags(mergedLinkKinds);

    // Already emptied above when replace=true, so no need to forward the diff-based replace flag.
    await get().brain.ingest(payload);

    if (sourceId) {
      const nodeIndex = new Map(get().sourceIndex);
      const nodeSet = new Set(nodeIndex.get(sourceId));
      for (const node of payload.nodes) {
        const nodeId = String(node.id);
        nodeSet.add(nodeId);
        get().brain.graph.setNodeAttribute(nodeId, "sourceId", sourceId);
      }

      const edgeIndex = new Map(get().edgeSourceIndex);
      const edgeSet = new Set(edgeIndex.get(sourceId));
      for (const link of payload.links) {
        const explicitId = link.id == null ? undefined : String(link.id);
        if (explicitId && get().brain.graph.hasEdge(explicitId)) {
          edgeSet.add(explicitId);
          continue;
        }
        const source = String(link.source);
        const target = String(link.target);
        const edgeKey = (get().brain.graph.outEdges(source) ?? []).find((key) => {
          const attrs = get().brain.graph.getEdgeAttributes(key);
          return attrs?.target === target && attrs?.type === link.type;
        });
        if (edgeKey) edgeSet.add(edgeKey);
      }

      if (nodeSet.size > 0) nodeIndex.set(sourceId, nodeSet);
      if (edgeSet.size > 0) edgeIndex.set(sourceId, edgeSet);
      set({ sourceIndex: nodeIndex, edgeSourceIndex: edgeIndex });
    }
  },
  removeSource: (sourceId) => {
    const { brain: b, sourceIndex, edgeSourceIndex } = get();
    const nodeIds = sourceIndex.get(sourceId);
    const edgeKeys = edgeSourceIndex.get(sourceId);
    if ((!nodeIds || nodeIds.size === 0) && (!edgeKeys || edgeKeys.size === 0)) return;

    const affectedNodeIds = new Set(nodeIds);
    for (const edgeKey of edgeKeys ?? []) {
      const claimedElsewhere = Array.from(edgeSourceIndex.entries()).some(
        ([otherSourceId, otherEdgeKeys]) => otherSourceId !== sourceId && otherEdgeKeys.has(edgeKey)
      );
      if (!claimedElsewhere && b.graph.hasEdge(edgeKey)) {
        const [sourceNodeId, targetNodeId] = b.graph.extremities(edgeKey);
        affectedNodeIds.add(sourceNodeId);
        affectedNodeIds.add(targetNodeId);
        b.mutate.dropEdge(edgeKey);
      }
    }

    const next = new Map(sourceIndex);
    next.delete(sourceId);
    const nextEdges = new Map(edgeSourceIndex);
    nextEdges.delete(sourceId);

    // Ref-counted deletion: a node leaves the brain only once no other enabled source bucket claims it.
    for (const nodeId of affectedNodeIds) {
      const claimedElsewhere = Array.from(next.values()).some((ids) => ids.has(nodeId));
      const stillConnected = b.graph.hasNode(nodeId) && (b.graph.edges(nodeId) ?? []).length > 0;
      if (!claimedElsewhere && !stillConnected) {
        b.mutate.dropNode(nodeId);
      }
    }

    set({ sourceIndex: next, edgeSourceIndex: nextEdges });
  },
  removeNodes: (nodeIds) => {
    const { brain: b, sourceIndex, edgeSourceIndex } = get();
    const present = nodeIds.filter((id) => b.graph.hasNode(id));
    if (present.length === 0) return;

    const incidentEdges = new Set(present.flatMap((id) => b.graph.edges(id) ?? []));

    for (const id of present) {
      b.mutate.dropNode(id);
    }

    // Prune the removed ids from every source bucket; drop now-empty buckets.
    const removed = new Set(present);
    const next = new Map<string, Set<string>>();
    for (const [src, ids] of sourceIndex) {
      const kept = new Set([...ids].filter((id) => !removed.has(id)));
      if (kept.size > 0) next.set(src, kept);
    }
    const nextEdges = new Map<string, Set<string>>();
    for (const [src, edgeKeys] of edgeSourceIndex) {
      const kept = new Set([...edgeKeys].filter((key) => !incidentEdges.has(key)));
      if (kept.size > 0) nextEdges.set(src, kept);
    }
    set({ sourceIndex: next, edgeSourceIndex: nextEdges });
  },
  updateNodeAttributes: (nodeId, attributes) => {
    get().brain.updateNodeAttributes(nodeId, attributes);
  },
  updateEdgeAttributes: (edgeKey, attributes) => {
    get().brain.updateEdgeAttributes(edgeKey, attributes);
  },
}));
