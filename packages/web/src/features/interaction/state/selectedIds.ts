import { useSyncExternalStore, useRef, useCallback } from "react";

import {
  collectActiveEdges,
  collectActiveNodes,
  getActiveEdgeKeys,
  getActiveNodeIds,
  useSelectionStore,
} from "./selectionStore";

import { useGraphStore } from "@/entities/brain/store/graphStore";
import { isEntityActive } from "@/shared/lib/graphAttrHelpers";

/**
 * Reads of the ephemeral "active" selection set held in `selectionStore`; backs the
 * `selected` grammar atom and every other consumer of the selection set.
 */

const EMPTY_SET = new Set<string>();

/** Imperative read: union of active (selected) node ids. */
export const getSelectedNodeIds = (): Set<string> => getActiveNodeIds();

/** Imperative read: union of active (selected) edge keys. */
export const getSelectedEdgeKeys = (): Set<string> => getActiveEdgeKeys();

const sameSet = (a: Set<string>, b: Set<string>): boolean => {
  if (a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
};

const useActiveSet = (
  collect: (state: ReturnType<typeof useSelectionStore.getState>) => Set<string>,
  active: boolean
): Set<string> => {
  const lastRef = useRef<Set<string>>(new Set());

  const getSnapshot = useCallback(() => {
    if (!active) return EMPTY_SET;
    const next = collect(useSelectionStore.getState());
    if (sameSet(lastRef.current, next)) return lastRef.current;
    lastRef.current = next;
    return next;
  }, [active, collect]);

  return useSyncExternalStore(useSelectionStore.subscribe, getSnapshot, getSnapshot);
};

export const useSelectedNodeIds = (active = true): Set<string> =>
  useActiveSet(collectActiveNodes, active);

export const useSelectedEdgeKeys = (active = true): Set<string> =>
  useActiveSet(collectActiveEdges, active);

/**
 * Whether a selected node's graph node is active RIGHT NOW: present and not
 * painted inactive (hidden, not in the current timeline Block, or awaiting a
 * fetch — anything derivation can flip back). Note this is a DIFFERENT
 * "active" than `selectionStore`'s: that one means "currently part of the
 * selection union"; this one means "currently visible in the scene".
 */
export const isGraphNodeActive = (
  nodeId: string,
  getNodeAttributes: (nodeId: string) => Record<string, unknown> | undefined
): boolean => {
  const attrs = getNodeAttributes(nodeId);
  if (!attrs) return false;
  return isEntityActive(attrs);
};

/**
 * Selected node ids whose graph node is active right now (K1 fix round 2,
 * controller ruling): `selectionStore` KEEPS an id whose node is merely
 * hidden, out of the current Block, or awaiting a fetch — only a genuinely
 * DROPPED node is pruned (`useSelectionIntegrity.ts`). That means the raw
 * union (`getSelectedNodeIds`/`useSelectedNodeIds`) can hold an id with
 * nothing on screen to act on. Every consumer that ACTS on the selection (F,
 * P, H, Expand, drag, reorder, arrow-walk, the node menu's Pin/Find-path)
 * must read this instead — see the lane K report for the full consumer list.
 * Selection HIGHLIGHT/label rendering (the `system:selection-active`
 * transient query in `features/scene/derivation/systemQueries.ts`, and the
 * determinism oracle that predicts it) legitimately keeps reading the raw
 * union: a dimmed-but-selected node should still SHOW as selected, only not
 * be acted upon.
 */
export const getActiveSelectedIds = (): Set<string> => {
  const graph = useGraphStore.getState().brain.graph;
  const out = new Set<string>();
  for (const id of getActiveNodeIds()) {
    if (isGraphNodeActive(id, (nodeId) => (graph.hasNode(nodeId) ? (graph.getNodeAttributes(nodeId) as unknown as Record<string, unknown>) : undefined))) {
      out.add(id);
    }
  }
  return out;
};

/**
 * Reactive counterpart of {@link getActiveSelectedIds}. Re-renders on every
 * `selectionStore` change (identical subscription to `useSelectedNodeIds`)
 * and re-filters by the CURRENT graph at each snapshot read — the same
 * "recompute fresh, memoize by content" shape `useActiveSet` uses, kept as
 * its own function since the graph read can't be a stable `useCallback` dep
 * the way `collect` is.
 */
export const useActiveSelectedIds = (active = true): Set<string> => {
  const lastRef = useRef<Set<string>>(new Set());

  const getSnapshot = useCallback(() => {
    if (!active) return EMPTY_SET;
    const next = getActiveSelectedIds();
    if (sameSet(lastRef.current, next)) return lastRef.current;
    lastRef.current = next;
    return next;
  }, [active]);

  return useSyncExternalStore(useSelectionStore.subscribe, getSnapshot, getSnapshot);
};
