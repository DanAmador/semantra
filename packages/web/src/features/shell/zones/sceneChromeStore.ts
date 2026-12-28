import { create } from "zustand";
import { persist } from "zustand/middleware";

import { followStorage, savedJson } from "@/shared/host/hostStorage";

export const SCENE_CHROME_STORAGE_KEY = "semantra.sceneChrome";

interface SceneChromeState {
  /** The Filters card is open; folded to its icon (the default) when false. */
  filtersOpen: boolean;
  setFiltersOpen: (open: boolean) => void;
  /** The same fold on a phone, kept apart so a desktop choice never opens the card over a phone's Scene. */
  filtersOpenPhone: boolean;
  setFiltersOpenPhone: (open: boolean) => void;
}

export type { SceneChromeState };

/**
 * Whether the Filters card is out or folded to its icon (spec R12, CR16). Presentation of this
 * browser, never the Workspace's and never a Layout's. (The query bar's own fold, `consoleOpen`, went
 * with the bar in ticket 073; a stored value of it is ignored.)
 */
export const useSceneChromeStore = create<SceneChromeState>()(
  persist(
    (set) => ({
      filtersOpen: false,
      setFiltersOpen: (open) => set({ filtersOpen: open }),
      filtersOpenPhone: false,
      setFiltersOpenPhone: (open) => set({ filtersOpenPhone: open }),
    }),
    {
      name: SCENE_CHROME_STORAGE_KEY,
      storage: savedJson(),
      partialize: (state) => ({ filtersOpen: state.filtersOpen, filtersOpenPhone: state.filtersOpenPhone }),
      // A stored value of the wrong shape (an older build's, a hand edit) is read as never chosen.
      merge: (persisted, current) => {
        const stored = (persisted ?? {}) as Partial<Record<"filtersOpen" | "filtersOpenPhone", unknown>>;
        return {
          ...current,
          ...(typeof stored.filtersOpen === "boolean" ? { filtersOpen: stored.filtersOpen } : {}),
          ...(typeof stored.filtersOpenPhone === "boolean" ? { filtersOpenPhone: stored.filtersOpenPhone } : {}),
        };
      },
    },
  ),
);
followStorage(useSceneChromeStore);
