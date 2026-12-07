import { create } from "zustand";

/**
 * The empty Scene card's place for the import offer (the sample, the file picker and the drop line),
 * beside the tour invitation. `SceneEmptyState` hands the element over while its card shows and
 * takes it back when the card goes; `SceneDatasetDropTarget`, which owns the import those buttons
 * share with a drop, portals the offer into it. No element, no offer.
 */
interface EmptySceneOfferSlotState {
  slot: HTMLElement | null;
  setSlot: (slot: HTMLElement | null) => void;
}

export const useEmptySceneOfferSlot = create<EmptySceneOfferSlotState>((set) => ({
  slot: null,
  setSlot: (slot) => set({ slot }),
}));
