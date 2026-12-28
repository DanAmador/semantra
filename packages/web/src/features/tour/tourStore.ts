import { create } from "zustand";
import { persist } from "zustand/middleware";

import type { StepBaseline } from "./useTourSnapshot";

import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { followStorage, savedJson } from "@/shared/host/hostStorage";

export type TourStatus = "idle" | "running";

interface TourStoreState {
  status: TourStatus;
  activeSequenceId?: string;
  stepIndex: number;
  /** Has this step's gate been satisfied at least once? See `nextLatch`. */
  gateLatched: boolean;
  baseline: StepBaseline;
  /**
   * A beat's `goToBlock` reconcile is in flight.
   *
   * Store state rather than runner-local `useState` because it is read OUTSIDE
   * the runner: the Capture control (the toolbar's and the Timeline Panel's) disables itself while this is
   * true. Capturing mid-reconcile would record a half-reconciled scene as if it
   * were the block the visitor meant.
   */
  reconciling: boolean;
  /** Persisted so a returning visitor is not re-invited. */
  completedTourIds: string[];

  start: (sequenceId: string) => void;
  advance: () => void;
  back: () => void;
  finish: () => void;
  skip: () => void;
  abandon: () => void;
  setLatched: (latched: boolean) => void;
  setBaseline: (baseline: StepBaseline) => void;
  setReconciling: (reconciling: boolean) => void;
}

const FRESH_BASELINE: StepBaseline = { structural: 0, disabled: 0, settled: false };

/**
 * Every step transition clears `gateLatched`, the baseline, and `reconciling`.
 * A latch that survived a step change would carry the previous beat's earned
 * Next into the next beat, which is exactly the bug the latch exists to avoid
 * the inverse of. `reconciling` rides along for the same reason: a stale true
 * would leave Capture disabled after the tour moved on or ended.
 */
const enterStep = (stepIndex: number) => ({
  stepIndex,
  gateLatched: false,
  baseline: FRESH_BASELINE,
  reconciling: false,
});

const complete = (state: TourStoreState) => ({
  status: "idle" as const,
  ...enterStep(0),
  completedTourIds: state.activeSequenceId
    ? [...new Set([...state.completedTourIds, state.activeSequenceId])]
    : state.completedTourIds,
});

/**
 * Unposition the tour's timeline when the tour ends, however it ends (#64,
 * audit F19). The top bar's "Step" title and the Scene Queries "Step" banner
 * render from the current position, so leaving it set kept "Step Block 6" on
 * screen after the tour, as if the visitor were still inside a beat.
 *
 * The timeline itself stays (its tiles are there to scrub) and the scene is not
 * touched. A timeline the visitor switched to mid-tour is not the tour's, so its
 * position is left alone.
 */
const releaseTourTimeline = (tourSequenceId: string | undefined): void => {
  const sequences = useSequenceStore.getState();
  if (tourSequenceId === undefined || sequences.activeSequenceId !== tourSequenceId) return;
  sequences.setCurrentBlockIndex(null);
};

export const useTourStore = create<TourStoreState>()(
  persist(
    (set, get) => ({
      status: "idle",
      activeSequenceId: undefined,
      stepIndex: 0,
      gateLatched: false,
      baseline: FRESH_BASELINE,
      reconciling: false,
      completedTourIds: [],

      start: (sequenceId) =>
        set({ status: "running", activeSequenceId: sequenceId, ...enterStep(0) }),
      advance: () => set((s) => enterStep(s.stepIndex + 1)),
      back: () => set((s) => enterStep(Math.max(0, s.stepIndex - 1))),
      finish: () => {
        releaseTourTimeline(get().activeSequenceId);
        set(complete);
      },
      skip: () => {
        releaseTourTimeline(get().activeSequenceId);
        set(complete);
      },
      // The NON-RECORDING exit. `finish`/`skip` are things the visitor did, so
      // both retire the tour through `complete`, which writes into the
      // PERSISTED `completedTourIds`. A document change is not: when the runner
      // ends a tour whose beats vanished (the last narrated block deleted, a
      // workspace restore replacing the sequences), recording a completion the
      // visitor never made would suppress the invitation forever. `enterStep(0)`
      // still resets the latch, baseline and `reconciling`.
      abandon: () => {
        releaseTourTimeline(get().activeSequenceId);
        set({ status: "idle", ...enterStep(0) });
      },
      setLatched: (gateLatched) => set({ gateLatched }),
      setBaseline: (baseline) => set({ baseline }),
      setReconciling: (reconciling) => set({ reconciling }),
    }),
    {
      name: "semantra.tour.v1",
      storage: savedJson(),
      // Only completion is durable. Mid-tour position is session state: resuming
      // someone into beat 4 of a scene they no longer have would be worse than
      // re-offering the tour. `reconciling` in particular must NEVER persist: a
      // rehydrated true would disable Capture forever with no run to clear it.
      partialize: (s) => ({ completedTourIds: s.completedTourIds }),
    },
  ),
);
followStorage(useTourStore);
