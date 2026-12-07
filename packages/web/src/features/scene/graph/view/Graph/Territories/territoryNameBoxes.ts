import { create } from "zustand";

/**
 * The boxes the map's Group names occupy on screen (CSS pixels from the canvas's top-left
 * corner), for the node labels to keep off (`labelBudget.ts`, `obstacles`). The territories
 * layer publishes them when it places the names, and clears them when none are shown or it
 * unmounts. Between placements the names follow their Groups, so these boxes are the ones
 * from the last placement.
 *
 * Presentation only, like the group colour store: it paints nothing and is not a query.
 */
export interface TerritoryNameBox {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

interface TerritoryNameBoxState {
  boxes: readonly TerritoryNameBox[];
}

const NO_BOXES: readonly TerritoryNameBox[] = Object.freeze([]);

export const useTerritoryNameBoxesStore = create<TerritoryNameBoxState>(() => ({ boxes: NO_BOXES }));

const sameBoxes = (a: readonly TerritoryNameBox[], b: readonly TerritoryNameBox[]): boolean =>
  a.length === b.length &&
  a.every((box, index) => {
    const other = b[index]!;
    return box.x0 === other.x0 && box.x1 === other.x1 && box.y0 === other.y0 && box.y1 === other.y1;
  });

/** Written only by the territories layer. Skips the write when the boxes are unchanged. */
export const publishTerritoryNameBoxes = (boxes: readonly TerritoryNameBox[]): void => {
  if (sameBoxes(useTerritoryNameBoxesStore.getState().boxes, boxes)) return;
  useTerritoryNameBoxesStore.setState({ boxes: boxes.length === 0 ? NO_BOXES : [...boxes] });
};

/** No Group name is shown any more. */
export const clearTerritoryNameBoxes = (): void => publishTerritoryNameBoxes(NO_BOXES);

/** The published boxes, read outside React (the label ranking reads them when it picks). */
export const getTerritoryNameBoxes = (): readonly TerritoryNameBox[] => useTerritoryNameBoxesStore.getState().boxes;
