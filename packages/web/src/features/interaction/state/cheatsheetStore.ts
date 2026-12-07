import { create } from "zustand";

/** Open/closed state for the keyboard shortcuts cheatsheet (`?`, #59). Pure UI state: never a NamedQuery, never touches the graph. */
interface CheatsheetStoreState {
  isOpen: boolean;
  open: () => void;
  close: () => void;
  toggle: () => void;
}

export const useCheatsheetStore = create<CheatsheetStoreState>((set) => ({
  isOpen: false,
  open: () => set({ isOpen: true }),
  close: () => set({ isOpen: false }),
  toggle: () => set((state) => ({ isOpen: !state.isOpen })),
}));
