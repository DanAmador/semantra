import { create } from "zustand";

/**
 * The Group the legend (the Groups tab) is pointing at (#129): a row under the cursor, or a focused row.
 * The territories layer lights that Group's territory and opens its card at the given point, as
 * it does for a territory under the cursor, so a legend row and the map read as one thing (the
 * prototype's "point at a row in the legend: the territory lights and the card opens").
 *
 * The legend is the only writer. Presentation only, like the territory hover store: it paints no
 * node and no brain attribute, so it is not a query.
 */
export interface PointedGroup {
  /** The Grouping line the Group belongs to. */
  groupingQueryId: string;
  groupId: string;
  /** Where the card should open, in viewport (client) pixels. */
  clientX: number;
  clientY: number;
}

interface GroupPointerState {
  pointed: PointedGroup | null;
}

export const useGroupPointerStore = create<GroupPointerState>(() => ({ pointed: null }));

export const pointAtGroup = (pointed: PointedGroup): void => {
  const current = useGroupPointerStore.getState().pointed;
  if (
    current &&
    current.groupingQueryId === pointed.groupingQueryId &&
    current.groupId === pointed.groupId &&
    current.clientX === pointed.clientX &&
    current.clientY === pointed.clientY
  ) {
    return;
  }
  useGroupPointerStore.setState({ pointed });
};

/** Clears the pointer, or only when it still names `groupId`, so a late leave never clears a newer point. */
export const clearPointedGroup = (groupId?: string): void => {
  const current = useGroupPointerStore.getState().pointed;
  if (!current) return;
  if (groupId !== undefined && current.groupId !== groupId) return;
  useGroupPointerStore.setState({ pointed: null });
};
