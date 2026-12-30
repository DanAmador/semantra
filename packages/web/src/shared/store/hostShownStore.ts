import { create } from "zustand";

interface HostShownState {
  /** The nodes to name on the canvas: what the pane was asked for. */
  nodeIds: string[];
  /** The scene id of the one note whose links are shown: its dot wears the ring, and its links are named too. */
  subject: string | null;
  /** The last view is on its way back. */
  restoring: boolean;
  /** The person keeps the note shown: opening another does not swap it. */
  pinned: boolean;
  /** The open note the pane has answered, by swapping to it or by keeping what it shows. A different open note is news. */
  answered: string | null;
}

/** What the plugin's pane was asked for, and how it stands to the note open in the host's editor. */
export const useHostShownStore = create<HostShownState>(() => ({
  nodeIds: [],
  subject: null,
  restoring: false,
  pinned: false,
  answered: null,
}));
