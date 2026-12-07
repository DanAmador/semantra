import { create } from "zustand";

/**
 * A post-reload scene restore runs 10-45s while the canvas is still empty.
 * `runSceneRestore` mirrors its pool progress here so `useActiveJobs` can project
 * a single "Restoring scene... k/n" job instead of looking finished, and the
 * empty-state card stays away while a restore is pending.
 *
 * Restore passes can overlap: StrictMode double-invokes the scene's mount effect
 * (the cancelled first run still settles its in-flight fetches after the second run
 * started), and a share link or a "Continue" restore can start while a mount restore
 * is draining. Each `start` opens a pass and adds its work; the state only resets
 * when the LAST open pass finishes, so one run finishing never ends another's.
 */
interface RestoreProgressState {
  /** True while any restore pass is draining. */
  active: boolean;
  /** Queries the open passes are (re)materializing, summed. */
  total: number;
  /** Queries whose restore has settled so far, across the open passes. */
  completed: number;
  /** Open passes. Internal bookkeeping for overlap; readers use `active`. */
  passes: number;
  /** Open a pass over `total` queries (no-op when total is 0: nothing to wait for). */
  start: (total: number) => void;
  /** Mark one more query settled. */
  tick: () => void;
  /** Close one pass; the pill's restore row disappears when the last one closes. */
  finish: () => void;
}

export const useRestoreProgressStore = create<RestoreProgressState>((set) => ({
  active: false,
  total: 0,
  completed: 0,
  passes: 0,
  start: (total) =>
    total > 0
      ? set((state) => ({
          active: true,
          passes: state.passes + 1,
          total: (state.active ? state.total : 0) + total,
          completed: state.active ? state.completed : 0,
        }))
      : undefined,
  tick: () => set((state) => ({ completed: state.completed + 1 })),
  finish: () =>
    set((state) =>
      state.passes > 1
        ? { passes: state.passes - 1 }
        : { active: false, total: 0, completed: 0, passes: 0 },
    ),
}));
