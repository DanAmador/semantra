import { create } from "zustand";

/**
 * Where focus goes once one of Your mappings is deleted (#196): to the list, on the Your mappings
 * group. The pane that asked goes with the mapping, and with it the button that opened the dialog,
 * so the dialog has nothing of its own to give focus back to. Asked for in the same update as the
 * delete; the library's list takes it as it renders without the mapping (`LibraryFace`), before
 * the drawer decides where focus goes (a child's effect runs before its parent's), so the drawer
 * does not hand it to the pane that takes the deleted one's place.
 */
interface LibraryFocusState {
  /** The Your mappings group is to take focus the next time the list renders. */
  mineAsked: boolean;
  askForMine: () => void;
  mineTaken: () => void;
}

export const useLibraryFocusStore = create<LibraryFocusState>((set) => ({
  mineAsked: false,
  askForMine: () => set({ mineAsked: true }),
  mineTaken: () => set({ mineAsked: false }),
}));
