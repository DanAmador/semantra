import { create } from "zustand";

import {
  cancelScheduled,
  schedule,
  type TimerHandle,
} from "@/shared/lib/deterministicClock";

/**
 * The just-landed result set the `system:new-result` transient query reads: a
 * short-lived set of node ids marked by the producer-result choke point
 * (`useRecentResultGlow`) and self-expiring through the injectable clock seam.
 * This is what makes a query run VISIBLE — results glow for a few seconds
 * instead of silently landing off in the node soup (2026-07-24 audit).
 * Highlight only: a run can land hundreds of nodes, so labeling this set would
 * bury the graph in text no one asked for. Labels come from the per-query `T`
 * toggle (`labelsEnabled`) and from gesture-scoped system authorities.
 */

export const RECENT_RESULT_GLOW_TTL_MS = 5_000;

interface RecentResultGlowState {
  nodeIds: ReadonlySet<string>;
  /** Replace the glow set and restart the expiry clock. */
  mark: (ids: Iterable<string>) => void;
  /** Empty immediately and cancel any pending expiry. */
  clear: () => void;
}

let expiryHandle: TimerHandle | null = null;

const cancelExpiry = () => {
  if (expiryHandle !== null) {
    cancelScheduled(expiryHandle);
    expiryHandle = null;
  }
};

export const useRecentResultGlowStore = create<RecentResultGlowState>((set) => ({
  nodeIds: new Set<string>(),
  mark: (ids) => {
    const next = new Set(ids);
    cancelExpiry();
    if (next.size > 0) {
      expiryHandle = schedule(() => {
        expiryHandle = null;
        set({ nodeIds: new Set<string>() });
      }, RECENT_RESULT_GLOW_TTL_MS);
    }
    set({ nodeIds: next });
  },
  clear: () => {
    cancelExpiry();
    set({ nodeIds: new Set<string>() });
  },
}));
