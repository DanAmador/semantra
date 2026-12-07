import { create } from "zustand";

/** The "semantic sinks are stale, click to re-score" seam: {@link useSceneNodeRevision} mirrors the pending count here so `useActiveJobs` can project one queued job instead of a toast. */
interface SinkStalenessState {
  /** Nodes added/dropped since the last flush that a manual sink hasn't scored. */
  pendingCount: number;
  /** Re-score action (bumps scene revision + clears this store); null when idle. */
  flush: (() => void) | null;
  /** Counts the Dataset re-reads that finished: each tells the sinks to score the Scene as it is. */
  settledEpoch: number;
  /** How many Dataset re-reads are changing the Scene's nodes now; their churn is not counted as pending. */
  absorbing: number;
  setPending: (count: number, flush: () => void) => void;
  clear: () => void;
  /**
   * A Dataset is being read again (`rereadImportedDataset`): its nodes come and go, which is not the
   * person changing the Scene, and no sink has missed them. Until the returned release is called the
   * churn is not counted as pending; the release (call it in a `finally`) tells the sinks to score the
   * Scene as it is. What was already pending stays.
   */
  absorb: () => () => void;
}

export const useSinkStalenessStore = create<SinkStalenessState>((set) => ({
  pendingCount: 0,
  flush: null,
  settledEpoch: 0,
  absorbing: 0,
  setPending: (count, flush) => set({ pendingCount: count, flush }),
  clear: () => set({ pendingCount: 0, flush: null }),
  absorb: () => {
    set((state) => ({ absorbing: state.absorbing + 1 }));
    let released = false;
    return () => {
      if (released) return;
      released = true;
      set((state) => ({ absorbing: state.absorbing - 1, settledEpoch: state.settledEpoch + 1 }));
    };
  },
}));
