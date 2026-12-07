import { create } from "zustand";

import type { TerritoryCardModel } from "./territoryCard";

/**
 * The territory under the cursor, for the DOM hover card. Written only by the
 * territory layer (`TerritoriesLayer`), read only by `TerritoryHoverCard`.
 *
 * Deliberately not a transient query: it paints no node and no brain
 * attribute. It carries the card's text and position; the territory's own
 * brighten/dim is a uniform inside the territory layer.
 */
/** The Group a territory stands for, for the Group menu a right-click there opens (#148 M1). */
export interface TerritoryHoverGroup {
  /** The Grouping line that outlines it. */
  groupingQueryId: string;
  groupId: string;
  name: string;
  memberIds: readonly string[];
  /** A structural Group (a folder, a containment tree) hides its members; a category only its territory. */
  structural: boolean;
}

export interface TerritoryHover {
  /** Stable group key; a change means the cursor crossed into another territory. */
  groupKey: string;
  /** The territory's colour (sRGB hex), for the card's swatch. */
  color: string;
  card: TerritoryCardModel;
  /**
   * The pointer rests on the Group's name: a territory's name label or its legend row. Only then
   * does the card show (quiet-scene/136); empty territory still writes the hover, for the Group
   * menu a right-click there opens and a click's Group, but shows no card.
   */
  named?: boolean;
  /** The Group itself, when the territory stands for one. */
  group?: TerritoryHoverGroup;
  /** Cursor, in viewport (client) pixels. */
  clientX: number;
  clientY: number;
}

interface TerritoryHoverState {
  hover: TerritoryHover | null;
  setHover: (hover: TerritoryHover | null) => void;
}

export const useTerritoryHoverStore = create<TerritoryHoverState>((set) => ({
  hover: null,
  setHover: (hover) => set((state) => (state.hover === hover ? state : { hover })),
}));
