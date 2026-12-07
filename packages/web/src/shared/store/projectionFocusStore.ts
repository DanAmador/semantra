import { create } from "zustand";

export type ProjectionFocusMode = "off" | "dim" | "hide";

/**
 * The focus key the global (navbar) projection writes under. Per-selection projections write
 * under their own query id; the published `focusSet` is the union across all sources.
 */
const GLOBAL_PROJECTION_FOCUS_KEY = "system-projection-dimming";

export interface ProjectionFocusState {
  /** Merged union of every dim/hide source; the set painters read. */
  focusSet: Set<string>;
  mode: ProjectionFocusMode;
  version: number;
  /** Set (or replace) one source's dim/hide set, keyed by query id. Empty clears it. */
  setFocusSource: (key: string, focusSet: Set<string>, mode?: "dim" | "hide") => void;
  /** Drop one source's contribution from the union. */
  clearSource: (key: string) => void;
  /** Drop every source (used on teardown / tests). */
  clearAllSources: () => void;
  /** Legacy single-source API (global key), kept for the navbar default path. */
  setFocus: (focusSet: Set<string>, mode: ProjectionFocusMode) => void;
  clear: () => void;
}

const sameFocusSet = (a: Set<string>, b: Set<string>) => {
  if (a.size !== b.size) return false;
  for (const id of a) {
    if (!b.has(id)) return false;
  }
  return true;
};

interface SourceEntry {
  focusSet: Set<string>;
  mode: "dim" | "hide";
}

// Per-source sets, merged into the published `focusSet`. Kept module-level
// (not in store state) so the published shape stays the small one painters read.
const sources = new Map<string, SourceEntry>();

const mergeSources = (): Set<string> => {
  const merged = new Set<string>();
  for (const entry of sources.values()) {
    for (const id of entry.focusSet) merged.add(id);
  }
  return merged;
};

export const useProjectionFocusStore = create<ProjectionFocusState>((set) => {
  const publish = () => {
    const merged = mergeSources();
    let overallMode: ProjectionFocusMode = "off";

    if (sources.size > 0) {
      // "hide" wins over "dim" when sources disagree.
      let hasHide = false;
      let hasDim = false;
      for (const entry of sources.values()) {
        if (entry.mode === "hide") hasHide = true;
        if (entry.mode === "dim") hasDim = true;
      }
      if (hasHide) overallMode = "hide";
      else if (hasDim) overallMode = "dim";
    }

    set((state) => {
      if (state.mode === overallMode && sameFocusSet(state.focusSet, merged)) {
        return state;
      }
      return { focusSet: merged, mode: overallMode, version: state.version + 1 };
    });
  };

  return {
    focusSet: new Set(),
    mode: "off",
    version: 0,
    setFocusSource: (key, focusSet, mode = "dim") => {
      if (focusSet.size === 0) {
        sources.delete(key);
      } else {
        sources.set(key, { focusSet, mode });
      }
      publish();
    },
    clearSource: (key) => {
      if (!sources.delete(key)) return;
      publish();
    },
    clearAllSources: () => {
      if (sources.size === 0) {
        publish();
        return;
      }
      sources.clear();
      publish();
    },
    setFocus: (focusSet, mode) => {
      if (mode !== "off" && focusSet.size > 0) {
        sources.set(GLOBAL_PROJECTION_FOCUS_KEY, { focusSet, mode: mode as "dim" | "hide" });
      } else {
        sources.delete(GLOBAL_PROJECTION_FOCUS_KEY);
      }
      publish();
    },
    clear: () => {
      sources.clear();
      publish();
    },
  };
});
