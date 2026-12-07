import { create } from "zustand";

/** The scene id of the note open in the host's editor (Obsidian), when it is in the Scene. */
export const useHostActiveNoteStore = create<{ sceneId: string | null }>(() => ({ sceneId: null }));
