import { create } from "zustand";

import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useSourceBindingStore } from "@/entities/source/sourceBindingStore";

export type SceneDataStatus = "idle" | "loading" | "ready" | "error";

interface SceneSessionState {
  sceneVisible: boolean;
  // Whether the canvas is mounted; only goes false via explicit close (X button).
  // Detaching all sources does NOT close the scene.
  sceneOpen: boolean;
  dataStatus: SceneDataStatus;
  errorMessage: string | null;
  // The share slug this scene was opened from, or null for a fresh scene. Set by
  // SharedSceneRoute; read on Share for fork lineage and the "viewing a shared
  // scene" banner. Cleared on closeSession.
  originSlug: string | null;
  // The name that share was made under, for the tab and the Share dialog; null for an unnamed
  // or older share. Set and cleared with `originSlug`.
  originName: string | null;
  // The saved Workspace (#219) this Scene holds, or null for the browser's unsaved one. Set by
  // the first Save and by SavedWorkspaceRoute; cleared when `/scene` or a share link opens. Save
  // overwrites it when set, and asks for a name otherwise.
  savedWorkspace: { id: string; name: string } | null;

  // Whether queries or Datasets changed since the Scene was last loaded or saved (#215).
  dirty: boolean;
  // Counts those changes, so a Save that began before a later edit leaves the Scene dirty.
  revision: number;

  // Marks the Scene as matching what was loaded or saved. With `atRevision`, only if nothing
  // changed since that revision was read.
  markClean: (atRevision?: number) => void;
  closeSession: () => void;
  showScene: () => void;
  hideScene: () => void;
  setOriginSlug: (slug: string | null) => void;
  setOriginName: (name: string | null) => void;
  setSavedWorkspace: (workspace: { id: string; name: string } | null) => void;
  setDataStatus: (status: SceneDataStatus, errorMessage?: string | null) => void;
}

export const useSceneSessionStore = create<SceneSessionState>((set) => ({
  sceneVisible: false,
  sceneOpen: false,
  dataStatus: "idle",
  errorMessage: null,
  originSlug: null,
  originName: null,
  savedWorkspace: null,
  dirty: false,
  revision: 0,

  markClean: (atRevision) =>
    set((state) => (atRevision === undefined || atRevision === state.revision ? { dirty: false } : state)),

  showScene: () => set({ sceneVisible: true, sceneOpen: true }),

  hideScene: () => set({ sceneVisible: false }),

  // Full teardown (X button only): clears all state and destroys the canvas.
  closeSession: () => {
    useSceneDataSourceStore.getState().clearAll();
    set({
      sceneVisible: false,
      sceneOpen: false,
      dataStatus: "idle",
      errorMessage: null,
      originSlug: null,
      originName: null,
      savedWorkspace: null,
      dirty: false,
    });
  },

  // A new origin (or none) drops the old one's name; `setOriginName` sets the new one's.
  setOriginSlug: (slug) => set({ originSlug: slug, originName: null }),

  setOriginName: (name) => set({ originName: name }),

  setSavedWorkspace: (workspace) => set({ savedWorkspace: workspace }),

  setDataStatus: (status, errorMessage = null) =>
    set({ dataStatus: status, errorMessage: errorMessage ?? null }),
}));

// Queries or Datasets (attach, detach) changing is what makes a Scene unsaved. Run status and
// loaded data are not edits, so they are not watched.
const markChanged = () => useSceneSessionStore.setState((s) => ({ dirty: true, revision: s.revision + 1 }));
useNamedQueryStore.subscribe((state, prev) => {
  if (state.queries !== prev.queries) markChanged();
});
useSourceBindingStore.subscribe((state, prev) => {
  if (state.attachedSources !== prev.attachedSources) markChanged();
});

/**
 * Whether the Scene is alive but parked behind another page (Settings, say): its document-level
 * shortcuts must stay quiet then, or T, G, Ctrl+K and the rest act on a Scene nobody can see.
 * False before the Scene first shows, so a Scene rendered on its own (a test) still hears keys.
 */
export const isSceneParked = (): boolean => {
  const { sceneOpen, sceneVisible } = useSceneSessionStore.getState();
  return sceneOpen && !sceneVisible;
};
