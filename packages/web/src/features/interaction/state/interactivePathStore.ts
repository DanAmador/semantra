import { create } from "zustand";

/**
 * Transient UI-only state for the "draw a path" gesture; never touches the graphology
 * graph. The rubber-band line is a standalone R3F overlay reading `startNodeId` + the
 * live pointer, kept out of physics/raycasting/graph counts. Durable paths live in `pathStore`; this only handles the in-flight gesture and hands off on commit.
 */
interface InteractivePathStoreState {
  /** True while the user is dragging a candidate path edge from `startNodeId`. */
  isActive: boolean;
  /** The node the path is being drawn *from* (the fixed end of the rubber-band), or null if awaiting first pick. */
  startNodeId: string | null;
  /** Begin the gesture, optionally from a starting node. Pure UI state, never mutates the graph. */
  activate: (startNodeId?: string | null) => void;
  /** End the gesture and tear down the overlay. */
  deactivate: () => void;
  /** Restore the initial (idle) gesture state, used on workspace hydration. */
  reset: () => void;
}

export const useInteractivePathStore = create<InteractivePathStoreState>((set) => ({
  isActive: false,
  startNodeId: null,
  activate: (startNodeId = null) => set({ isActive: true, startNodeId }),
  deactivate: () => set({ isActive: false, startNodeId: null }),
  reset: () => set({ isActive: false, startNodeId: null }),
}));
