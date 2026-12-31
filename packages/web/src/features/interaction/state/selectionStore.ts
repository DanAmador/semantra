import { create } from "zustand";

import {
  applySetOp,
  resolveSelectionMode,
  type SelectionModeInput,
} from "@/shared/lib/setOperations";

/**
 * Ephemeral "active" selection set: never serialized, union of clicked/marquee
 * nodes+edges, the inspected node, and in-flight drag nodes. Read by useDerivationSync
 * (isActive paint) and the `selected` grammar atom; may later be promoted to a durable query.
 */
interface SelectionStoreState {
  nodes: Set<string>;
  edges: Set<string>;
  inspectedNodeId: string | null;
  dragNodes: Set<string>;

  applyNodes: (ids: Set<string>, mode?: SelectionModeInput) => void;
  applyEdges: (keys: Set<string>, mode?: SelectionModeInput) => void;
  clear: (target?: "nodes" | "edges" | "all") => void;
  setInspectedNodeId: (id: string | null) => void;
  setDragNodes: (ids: Set<string>) => void;
  clearDragNodes: () => void;
  pruneMissingNodes: (nodeExists: (id: string) => boolean) => void;
}

/** How many re-reads are under way that take nodes out of the graph only to put them back. */
let pruneHolds = 0;

/**
 * Keep the selection while a re-read takes its nodes out and puts them back: until the returned
 * release is called, `pruneMissingNodes` lets go of nothing. The release then prunes once, so a
 * node the new read no longer has still leaves.
 */
export const holdSelectionPrune = (nodeExists: (id: string) => boolean): (() => void) => {
  pruneHolds += 1;
  return () => {
    pruneHolds -= 1;
    useSelectionStore.getState().pruneMissingNodes(nodeExists);
  };
};

export const useSelectionStore = create<SelectionStoreState>((set) => ({
  nodes: new Set<string>(),
  edges: new Set<string>(),
  inspectedNodeId: null,
  dragNodes: new Set<string>(),

  applyNodes: (ids, mode) =>
    set((state) => ({
      nodes: applySetOp(state.nodes, ids, resolveSelectionMode(mode, "replace")),
    })),
  applyEdges: (keys, mode) =>
    set((state) => ({
      edges: applySetOp(state.edges, keys, resolveSelectionMode(mode, "replace")),
    })),
  // `inspectedNodeId` names a node, so it resets whenever `nodes` does
  // ("all"/"nodes"), and is left alone by an edges-only clear.
  clear: (target = "all") =>
    set((state) => ({
      nodes: target === "edges" ? state.nodes : new Set<string>(),
      edges: target === "nodes" ? state.edges : new Set<string>(),
      inspectedNodeId: target === "edges" ? state.inspectedNodeId : null,
    })),
  setInspectedNodeId: (id) => set({ inspectedNodeId: id }),
  setDragNodes: (ids) => set({ dragNodes: new Set(ids) }),
  clearDragNodes: () =>
    set((state) => (state.dragNodes.size === 0 ? state : { dragNodes: new Set<string>() })),

  // K1 (fix round 2, controller ruling): the selection's single prune point,
  // fired only when a selected node is genuinely DROPPED from the graph (an
  // undo that removes the query that added it, the query removed outright, a
  // dataset detach) — never merely because it went inactive (Hide, out of
  // the current timeline Block, awaiting a fetch: all of those legitimately
  // last anywhere from instant to ~30s, so a node is kept selected through
  // them on purpose). `nodeExists` is supplied by the caller (a graph read,
  // never imported here, so this store stays graph-free and directly
  // testable) and is called synchronously — there is nothing to defer once
  // the node is actually gone.
  pruneMissingNodes: (nodeExists) =>
    set((state) => {
      if (pruneHolds > 0) return state;
      if (state.nodes.size === 0 && state.inspectedNodeId === null) return state;

      let nodesChanged = false;
      const nodes = new Set<string>();
      for (const id of state.nodes) {
        if (nodeExists(id)) {
          nodes.add(id);
        } else {
          nodesChanged = true;
        }
      }

      const inspectedNodeId =
        state.inspectedNodeId !== null && !nodeExists(state.inspectedNodeId)
          ? null
          : state.inspectedNodeId;

      if (!nodesChanged && inspectedNodeId === state.inspectedNodeId) return state;
      return { nodes: nodesChanged ? nodes : state.nodes, inspectedNodeId };
    }),
}));

/** The active node set: clicked nodes ∪ inspected node ∪ drag-affected nodes. */
export const collectActiveNodes = (state: SelectionStoreState): Set<string> => {
  const out = new Set(state.nodes);
  if (state.inspectedNodeId) out.add(state.inspectedNodeId);
  state.dragNodes.forEach((id) => out.add(id));
  return out;
};

/** The active edge set. Edges are click-only (no inspected/drag contribution). */
export const collectActiveEdges = (state: SelectionStoreState): Set<string> =>
  new Set(state.edges);

/** Imperative read: union of active node ids. */
export const getActiveNodeIds = (): Set<string> =>
  collectActiveNodes(useSelectionStore.getState());

/** Imperative read: union of active edge keys. */
export const getActiveEdgeKeys = (): Set<string> =>
  collectActiveEdges(useSelectionStore.getState());
