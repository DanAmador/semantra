import { create } from "zustand";

/** Where the view cube's centre sits, in CSS px from the scene's top-left corner. */
export interface ViewCubeAnchor {
  x: number;
  y: number;
}

interface ViewCubeSlotState {
  anchor: ViewCubeAnchor | null;
  setAnchor: (anchor: ViewCubeAnchor | null) => void;
}

/**
 * The view cube draws inside the WebGL canvas (R3F `<Hud>`), so the DOM layout
 * zones cannot place it. Instead the top-right zone reserves an empty slot
 * under the toolbar and publishes the slot's centre here; the cube reads it and
 * draws there. Pure UI geometry, never a query.
 */
export const useViewCubeSlotStore = create<ViewCubeSlotState>((set, get) => ({
  anchor: null,
  setAnchor: (anchor) => {
    const current = get().anchor;
    if (current === anchor) return;
    if (current && anchor && current.x === anchor.x && current.y === anchor.y) return;
    set({ anchor });
  },
}));
