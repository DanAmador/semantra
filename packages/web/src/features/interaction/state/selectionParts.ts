import { useMemo } from "react";
import { create } from "zustand";

import { useActiveSelectedIds } from "./selectedIds";

import type { SelectionMode } from "@/shared/lib/setOperations";

/**
 * The parts a selection was collected in, in order: each gesture that adds to it is one part (a
 * clicked node, a Group's members, a box). A path through the selection goes from part to part
 * (`pathFromSelection.ts`), so selecting Group A, then Shift-clicking Group B draws the routes
 * from A to B.
 *
 * Ephemeral like `selectionStore`, and never the source of truth for WHICH nodes are selected:
 * `selectionParts()` reconciles the parts with the selection, so any writer that changes the
 * selection without a part (an arrow walk, a prune, an undo) is still read correctly.
 */

export type SelectionPartKind = "node" | "group" | "box";

export interface SelectionPart {
  kind: SelectionPartKind;
  nodeIds: readonly string[];
  /** A Group's name; a node or box part is named from its nodes when read. */
  label?: string;
  /**
   * A Group part's Grouping line (a query id) and Group id, when it knows them: a path makes the
   * part an `inGroup` stop, so the stop follows the Group's members (#232, #233).
   */
  groupingQueryId?: string;
  groupId?: string;
}

interface SelectionPartsState {
  parts: readonly SelectionPart[];
  record: (part: SelectionPart, mode: SelectionMode) => void;
  clear: () => void;
}

/** A part without some of its nodes: a Group taken apart by hand is no longer the whole Group. */
const withoutIds = (parts: readonly SelectionPart[], ids: ReadonlySet<string>): SelectionPart[] =>
  parts
    .map((part) => {
      const nodeIds = part.nodeIds.filter((id) => !ids.has(id));
      if (nodeIds.length === part.nodeIds.length) return part;
      const { groupingQueryId: _grouping, groupId: _group, ...rest } = part;
      return { ...rest, nodeIds };
    })
    .filter((part) => part.nodeIds.length > 0);

export const useSelectionPartsStore = create<SelectionPartsState>((set) => ({
  parts: [],
  record: (part, mode) =>
    set((state) => {
      if (mode === "replace") return { parts: part.nodeIds.length > 0 ? [part] : [] };
      if (mode === "remove") return { parts: withoutIds(state.parts, new Set(part.nodeIds)) };
      // Adding: a plain node or box adds only what no part holds yet; a Group is its own part
      // even when some of its members were picked before, so a path can run to it.
      const held = new Set(state.parts.flatMap((existing) => existing.nodeIds));
      const nodeIds = part.kind === "group" ? part.nodeIds : part.nodeIds.filter((id) => !held.has(id));
      if (nodeIds.length === 0) return state;
      return { parts: [...state.parts, { ...part, nodeIds }] };
    }),
  clear: () => set((state) => (state.parts.length === 0 ? state : { parts: [] })),
}));

/** The part a selection gesture made when its caller named none: one node, or a box of several. */
export const plainPart = (ids: Iterable<string>): SelectionPart => {
  const nodeIds = [...ids];
  return { kind: nodeIds.length === 1 ? "node" : "box", nodeIds };
};

/**
 * The parts, as the selection holds them now: each part keeps only its nodes still selected
 * (in `selected`), an emptied part drops, and a selected node no part holds becomes a part of
 * its own at the end.
 */
export const reconcileParts = (
  parts: readonly SelectionPart[],
  selected: ReadonlySet<string>,
): SelectionPart[] => {
  const out: SelectionPart[] = [];
  const held = new Set<string>();
  for (const part of parts) {
    const nodeIds = part.nodeIds.filter((id) => selected.has(id));
    if (nodeIds.length === 0) continue;
    nodeIds.forEach((id) => held.add(id));
    out.push(nodeIds.length === part.nodeIds.length ? part : { ...part, nodeIds });
  }
  for (const id of selected) {
    if (!held.has(id)) out.push({ kind: "node", nodeIds: [id] });
  }
  return out;
};

/** The selection's parts, reconciled with the nodes selected and on screen now. */
export const useSelectionParts = (): SelectionPart[] => {
  const parts = useSelectionPartsStore((state) => state.parts);
  const selected = useActiveSelectedIds();
  return useMemo(() => reconcileParts(parts, selected), [parts, selected]);
};
