import { create } from "zustand";

import { applySetOp, resolveSelectionMode, type SelectionModeInput } from "@/shared/lib/setOperations";
import { normalizeOptionalStringSetInput } from "@/shared/lib/stringSets";

export interface HoveredEdgeState {
  key: string;
  sourceId: string | null;
  targetId: string | null;
}

interface HoverStoreState {
  hoveredNodeIds: Set<string>;
  hoveredEdgeKeys: Set<string>;
  highlightedEdgeKeys: Set<string>;
  setHoveredNode: (
    nodeId: string | Set<string> | null,
    mode?: SelectionModeInput
  ) => void;
  setHoveredEdge: (
    edge: string | Set<string> | HoveredEdgeState | null,
    mode?: SelectionModeInput
  ) => void;
  setHighlightedEdges: (
    edgeKeys: string | Set<string> | string[] | null,
    mode?: SelectionModeInput
  ) => void;
  clearHighlightedEdges: () => void;
  clearHovered: () => void;
}

/** Same members: a write that would change nothing keeps the set, so no subscriber hears it. */
const sameMembers = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const item of a) if (!b.has(item)) return false;
  return true;
};

/**
 * `next` for a hover set, or `state` itself when it holds the same members: the edge picker writes
 * "no hovered edge" every frame the pointer is over the Scene, and the derivation re-derives the
 * whole graph on every notification (30 ms a frame at 35k nodes).
 */
const settingIfChanged = <K extends "hoveredNodeIds" | "hoveredEdgeKeys" | "highlightedEdgeKeys">(
  state: HoverStoreState,
  key: K,
  next: Set<string>,
): HoverStoreState | Pick<HoverStoreState, K> =>
  sameMembers(state[key], next) ? state : ({ [key]: next } as Pick<HoverStoreState, K>);

export const useHoverStore = create<HoverStoreState>((set) => ({
  hoveredNodeIds: new Set(),
  hoveredEdgeKeys: new Set(),
  highlightedEdgeKeys: new Set(),
  setHoveredNode: (nodeId, modeInput) => {
    const normalizedIds = normalizeOptionalStringSetInput(nodeId);
    const resolvedMode = resolveSelectionMode(modeInput ?? "replace", "replace");

    set((state) =>
      settingIfChanged(state, "hoveredNodeIds", applySetOp(state.hoveredNodeIds, normalizedIds, resolvedMode)),
    );
  },
  setHoveredEdge: (edge, modeInput) => {
    const resolvedMode = resolveSelectionMode(modeInput ?? "replace", "replace");

    let normalizedKeys: Set<string> | null = null;
    if (edge === null || edge === undefined) {
      normalizedKeys = null;
    } else if (typeof edge === "string" || edge instanceof Set) {
      normalizedKeys = normalizeOptionalStringSetInput(edge);
    } else {
      normalizedKeys = normalizeOptionalStringSetInput(edge.key);
    }

    set((state) =>
      settingIfChanged(state, "hoveredEdgeKeys", applySetOp(state.hoveredEdgeKeys, normalizedKeys, resolvedMode)),
    );
  },
  setHighlightedEdges: (edgeKeys, modeInput) => {
    const normalizedKeys = normalizeOptionalStringSetInput(edgeKeys);
    const resolvedMode = resolveSelectionMode(modeInput ?? "replace", "replace");

    set((state) =>
      settingIfChanged(
        state,
        "highlightedEdgeKeys",
        applySetOp(state.highlightedEdgeKeys, normalizedKeys, resolvedMode),
      ),
    );
  },
  clearHighlightedEdges: () =>
    set((state) => {
      if (state.highlightedEdgeKeys.size === 0) {
        return state;
      }
      return { highlightedEdgeKeys: new Set<string>() };
    }),
  clearHovered: () =>
    set((state) => {
      if (state.hoveredNodeIds.size === 0 && state.hoveredEdgeKeys.size === 0 && state.highlightedEdgeKeys.size === 0) {
        return state;
      }
      return {
        hoveredNodeIds: new Set<string>(),
        hoveredEdgeKeys: new Set<string>(),
        highlightedEdgeKeys: new Set<string>(),
      };
    }),
}));
