import { create } from "zustand";

/**
 * UI-shorthand state for the explicit "selection tool": armed by a canvas
 * long-press or a chrome toggle, read by `SelectionHandler` to decide whether a
 * plain tap toggles membership instead of replacing the selection. Not
 * persisted; the selection itself still rides `selectionStore` → system queries.
 */

export type SelectionTool = "none" | "select";

interface SelectionToolStoreState {
  tool: SelectionTool;
  marquee: boolean;
  setTool: (tool: SelectionTool) => void;
  setMarquee: (marquee: boolean) => void;
  exitTool: () => void;
}

export const useSelectionToolStore = create<SelectionToolStoreState>((set) => ({
  tool: "none",
  marquee: false,
  setTool: (tool) => set({ tool }),
  setMarquee: (marquee) => set({ marquee }),
  exitTool: () => set({ tool: "none", marquee: false }),
}));
