import { create } from "zustand";

/** A "Group by meaning" asked for before Similar has read the notes. With no count: the last one, else the default. */
export interface NoteGroupsRequest {
  datasetId: string;
  count?: number;
}

interface NoteGroupsRequestState {
  /** Waiting for Similar, run by `noteGroupsDoor.ts` as soon as it is ready. */
  request: NoteGroupsRequest | null;
  /** The "Group by meaning" the Group button switched off last: its next press brings that one back. */
  resumeId: string | null;
}

export const useNoteGroupsRequestStore = create<NoteGroupsRequestState>(() => ({ request: null, resumeId: null }));

/** Whether the Scene is about to be grouped by meaning, so nothing should group it another way by itself. */
export const isNoteGroupsRequested = (): boolean => useNoteGroupsRequestStore.getState().request !== null;

/** Another grouping was picked, or Cancel: the one waiting for Similar is no longer wanted. */
export const cancelNoteGroupsRequest = (): void => {
  if (isNoteGroupsRequested()) useNoteGroupsRequestStore.setState({ request: null });
};
