import { create, type StoreApi, type UseBoundStore } from "zustand";

/**
 * What the lens dock shows: one kind of a Dataset (`key` is the kind as the Scene's nodes carry
 * it, "" for nodes with none), or one relation arrow (`key` is the arrow's id, `lensArrowId` or
 * `lensFoldId` in `lensModel.ts`).
 */
export type LensFocus =
  | { sourceId: string; type: "kind"; key: string }
  | { sourceId: string; type: "relation"; key: string };

/** Where a moved kind was put: a fraction of the map's width and height, so it keeps its place as the Scene resizes. */
export interface LensPin {
  x: number;
  y: number;
}

export interface LensState {
  /** The Blueprint is shown over the Scene. */
  open: boolean;
  focus: LensFocus | null;
  /**
   * The kinds the reader has moved, by `lensKindKey`: the auto-layout keeps each where it was put
   * and settles the others around it. Kept while the Blueprint is hidden, so showing it again finds
   * the map as it was left.
   */
  pins: Readonly<Record<string, LensPin>>;
  setOpen: (open: boolean) => void;
  toggle: () => void;
  setFocus: (focus: LensFocus | null) => void;
  setPin: (kind: string, pin: LensPin) => void;
  /** Hands every kind back to the auto-layout. */
  clearPins: () => void;
}

/**
 * The Blueprint toggle (#159): whether the Blueprint is composited over the Scene, the kinds the
 * reader has moved on it, and what the lens dock is open on. Presentation only: it changes no
 * Query and moves no node. Showing or hiding the Blueprint closes the dock.
 */
export const useLensStore: UseBoundStore<StoreApi<LensState>> = create<LensState>((set) => ({
  open: false,
  focus: null,
  pins: {},
  setOpen: (open) => set((state) => (state.open === open ? state : { open, focus: null })),
  toggle: () => set((state) => ({ open: !state.open, focus: null })),
  setFocus: (focus) => set({ focus }),
  setPin: (kind, pin) => set((state) => ({ pins: { ...state.pins, [kind]: pin } })),
  clearPins: () => set((state) => (Object.keys(state.pins).length === 0 ? state : { pins: {} })),
}));
