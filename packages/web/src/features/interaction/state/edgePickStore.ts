import { create } from "zustand";

import { renderQueue } from "@/features/scene/canvas/render/renderQueue";

/**
 * One edge pick on demand, for the relation menu (#148 M5: a connection had no menu). A right
 * press on the canvas asks the edge picker (`useEdgeGpuPicking`) what is under it; the picker
 * answers on its next frame, long before the button comes up, and the context menu providers
 * read the answer. Hover picking stays behind its own setting; this runs once per press.
 */

export interface EdgePick {
  /** The connection under the point, or null for none. */
  edgeId: string | null;
  clientX: number;
  clientY: number;
  /** When it was answered (`performance.now()`). */
  at: number;
}

interface EdgePickState {
  /** A point waiting for the picker. */
  pending: { clientX: number; clientY: number } | null;
  last: EdgePick | null;
  request: (clientX: number, clientY: number) => void;
  resolve: (edgeId: string | null) => void;
}

export const useEdgePickStore = create<EdgePickState>((set, get) => ({
  pending: null,
  last: null,
  request: (clientX, clientY) => {
    set({ pending: { clientX, clientY }, last: null });
    renderQueue.requestFrame("edge-pick-request");
  },
  resolve: (edgeId) => {
    const pending = get().pending;
    if (!pending) return;
    set({ pending: null, last: { edgeId, ...pending, at: performance.now() } });
  },
}));

/** An answer is for this right-click when it is this recent and this close to it. */
const FRESH_MS = 1500;
const NEAR_PX = 6;

/** The connection a right-click at this point landed on, answered for it just now; null for none. */
export const pickedEdgeAt = (clientX: number, clientY: number, now = performance.now()): string | null => {
  const last = useEdgePickStore.getState().last;
  if (!last || last.edgeId === null || now - last.at > FRESH_MS) return null;
  return Math.hypot(last.clientX - clientX, last.clientY - clientY) <= NEAR_PX ? last.edgeId : null;
};
