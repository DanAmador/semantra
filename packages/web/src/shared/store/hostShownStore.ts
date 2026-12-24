import { create } from "zustand";

/** What the plugin's pane was asked for: the nodes to name on the canvas, and whether the last view is on its way back. */
export const useHostShownStore = create<{ nodeIds: string[]; restoring: boolean }>(() => ({ nodeIds: [], restoring: false }));
