import { create } from "zustand";

import { SCENE_NODE_ROW_PREFIX } from "./sceneNodeRows";

import type { CommandCandidate } from "@/entities/query/command/text";
import type { CommandEntity } from "@/entities/query/command/text/queryTextTypes";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";

/**
 * Recent (#151): the last selected nodes, newest first, shown on the palette's empty query. In
 * memory, cleared with the rest of the Scene's transient state when a Workspace loads
 * (`resetTransientSceneState`). Driven by the selection itself, so a click, a pick and an arrow-key
 * walk all feed it and nothing else needs to call it.
 */
export const RECENT_LIMIT = 30;
export const RECENT_HEADING = "Recent";

export const useRecentNodesStore = create<{ ids: string[]; record: (id: string) => void; clear: () => void }>((set) => ({
  ids: [],
  record: (id) => set((s) => ({ ids: [id, ...s.ids.filter((x) => x !== id)].slice(0, RECENT_LIMIT) })),
  clear: () => set({ ids: [] }),
}));

// A node newly in the selection is recorded; so is a re-pick of the same ones (a same-size new set).
// ponytail: a multi-select records its ids in set order, not click order.
useSelectionStore.subscribe((state, prev) => {
  if (state.nodes === prev.nodes || state.nodes.size === 0) return;
  const added = [...state.nodes].filter((id) => !prev.nodes.has(id));
  const repeated = added.length === 0 && state.nodes.size === prev.nodes.size;
  for (const id of repeated ? state.nodes : added) useRecentNodesStore.getState().record(id);
});

/** Scene-node rows (picked like any "In this Scene" row) for recent nodes the Scene still shows. */
export const recentRows = (
  ids: readonly string[],
  entities: readonly CommandEntity[],
  isActive: (id: string) => boolean
): CommandCandidate[] => {
  const byId = new Map(entities.map((e) => [e.id, e]));
  const rows: CommandCandidate[] = [];
  for (const id of ids) {
    const entity = byId.get(id);
    if (!entity || !isActive(id)) continue;
    rows.push({
      id: `${SCENE_NODE_ROW_PREFIX}${id}`,
      label: entity.label,
      ...(entity.type ? { hint: entity.type } : {}),
      group: "Traversal",
      confidence: 1,
      program: { sourceText: entity.label, statements: [] },
      commands: [],
      diagnostics: [],
      chips: [],
      disabled: false,
    });
  }
  return rows;
};
