import type { SerializedDockview } from "dockview-react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { LayoutName } from "./namedLayouts";
import type { PanelId } from "./panelIds";

export const LAYOUT_STORAGE_KEY = "semantra.layouts.v1";

interface LayoutStoreState {
  /** The Layout this browser chose last; null until it chooses one. Persisted. */
  active: LayoutName | null;
  /**
   * The Layout on screen now: the chosen one, or the starting one when nothing was chosen (the
   * narrow default and the static demo's Explore are not choices, R9, R10). Not persisted.
   * Autosave writes into this one.
   */
  current: LayoutName | null;
  /** Each Layout as the person last arranged it. Persisted. */
  kept: Partial<Record<LayoutName, SerializedDockview>>;
  /**
   * Kept Layouts that get Scene Queries on the left the next time they load: the one-time migration
   * (v0 to v1, ticket 072) marks each kept docked Layout that lacks it. Persisted until taken.
   */
  sceneQueriesDue: readonly LayoutName[];
  /** Whether `name` was due, and no longer is. */
  takeSceneQueriesDue: (name: LayoutName) => boolean;
  /** A person picked a Layout: it is chosen and on screen. */
  choose: (name: LayoutName) => void;
  /** The layout put a Layout on screen without anyone choosing it (at start). */
  setCurrent: (name: LayoutName) => void;
  keep: (name: LayoutName, layout: SerializedDockview) => void;
  reset: (name: LayoutName) => void;
}

const SCENE_QUERIES: PanelId = "hierarchy-explorer";

type PersistedLayouts = Pick<LayoutStoreState, "active" | "kept" | "sceneQueriesDue">;

/** A kept arrangement that names the Panel, wherever it sits (a group, an edge, floating). */
const keptHasPanel = (layout: unknown, id: string): boolean => {
  const panels = (layout as { panels?: unknown } | null)?.panels;
  return typeof panels === "object" && panels !== null && id in panels;
};

const isArrangement = (layout: unknown): boolean => {
  const { grid, panels } = (layout ?? {}) as { grid?: unknown; panels?: unknown };
  return typeof grid === "object" && grid !== null && typeof panels === "object" && panels !== null;
};

/**
 * v0 to v1 (ticket 072): Scene Queries opens by default, so each docked Layout kept before that and
 * without it gets it once. Thin is left alone: its folded side group lists every Panel already.
 */
export const migrateLayouts = (persisted: unknown, version: number): PersistedLayouts => {
  const state = (persisted ?? {}) as Partial<PersistedLayouts>;
  // A kept entry that is not even the shape of a saved arrangement is dropped here, once, at load.
  const kept = Object.fromEntries(
    Object.entries(state.kept ?? {}).filter(([, layout]) => isArrangement(layout)),
  ) as PersistedLayouts["kept"];
  const sceneQueriesDue =
    version < 1
      ? (Object.keys(kept) as LayoutName[]).filter((name) => name !== "thin" && !keptHasPanel(kept[name], SCENE_QUERIES))
      : (state.sceneQueriesDue ?? []);
  return { active: state.active ?? null, kept, sceneQueriesDue };
};

/** Read `localStorage` at each call, not at import, and let a browser that refuses it keep Layouts for this page only. */
const browserStorage = {
  getItem: (key: string): string | null => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem: (key: string, value: string): void => {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Not kept past this page.
    }
  },
  removeItem: (key: string): void => {
    try {
      localStorage.removeItem(key);
    } catch {
      // Nothing to remove.
    }
  },
};

/** Layouts belong to the browser, never to a Workspace (spec §7, R7). */
export const useLayoutStore = create<LayoutStoreState>()(
  persist(
    (set, get) => ({
      active: null,
      current: null,
      kept: {},
      sceneQueriesDue: [],
      takeSceneQueriesDue: (name) => {
        if (!get().sceneQueriesDue.includes(name)) return false;
        set((state) => ({ sceneQueriesDue: state.sceneQueriesDue.filter((due) => due !== name) }));
        return true;
      },
      choose: (name) => set({ active: name, current: name }),
      setCurrent: (name) => set({ current: name }),
      keep: (name, layout) => set((state) => ({ kept: { ...state.kept, [name]: layout } })),
      reset: (name) =>
        set((state) => {
          const { [name]: _dropped, ...kept } = state.kept;
          // Reset builds the Layout as it ships, Scene Queries included: nothing is due any more.
          return { kept, sceneQueriesDue: state.sceneQueriesDue.filter((due) => due !== name) };
        }),
    }),
    {
      name: LAYOUT_STORAGE_KEY,
      storage: createJSONStorage(() => browserStorage),
      version: 1,
      migrate: migrateLayouts,
      partialize: (state): PersistedLayouts => ({
        active: state.active,
        kept: state.kept,
        sceneQueriesDue: state.sceneQueriesDue,
      }),
    },
  ),
);
