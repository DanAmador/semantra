import { create } from "zustand";

import { refusesDevOnlyPanel, type PanelId } from "../panelIds";

import { useDevModeStore } from "@/shared/config/devMode";

interface PhoneSheetState {
  /** The sheet is on screen to route to: `panelCommands` sends every open and close here while it is. */
  mounted: boolean;
  /** The sheet is up over the Scene. Hiding it keeps the tabs. */
  shown: boolean;
  /** The open Panels, in the order they were opened. In memory only: Layouts do not apply on a phone (spec §10). */
  tabs: readonly PanelId[];
  active: PanelId | null;
  /** Add the tab (or find it), make it active and show the sheet. A dev-only Panel with Developer tools off: nothing (F5). */
  open: (id: PanelId) => void;
  /** Remove the tab; the active one hands over to the tab before it (else after it), and the last one hides the sheet. */
  close: (id: PanelId) => void;
  hide: () => void;
  setMounted: (mounted: boolean) => void;
}

export const usePhoneSheetStore = create<PhoneSheetState>()((set) => ({
  mounted: false,
  shown: false,
  tabs: [],
  active: null,
  open: (id) => {
    if (refusesDevOnlyPanel(id, useDevModeStore.getState().devMode)) return;
    set((state) => ({
      tabs: state.tabs.includes(id) ? state.tabs : [...state.tabs, id],
      active: id,
      shown: true,
    }));
  },
  close: (id) =>
    set((state) => {
      const index = state.tabs.indexOf(id);
      if (index < 0) return state;
      const tabs = state.tabs.filter((tab) => tab !== id);
      const active = state.active === id ? (tabs[index - 1] ?? tabs[0] ?? null) : state.active;
      return { tabs, active, shown: tabs.length > 0 && state.shown };
    }),
  hide: () => set({ shown: false }),
  setMounted: (mounted) => set({ mounted }),
}));
