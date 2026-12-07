import { useDatasetsDrawerStore } from "./datasetsDrawerStore";

/**
 * Opens the Datasets faces on Library: everything that can be added to the Scene. For a way in from
 * outside the faces (the Workspace overview's "See what can be added", #204), as the In the Scene
 * face's own link does it (`showLibrary`), so the pane shows what it had. Presentation only: it
 * changes nothing in the Scene.
 */
export const openLibraryInScene = (): void => {
  useDatasetsDrawerStore.getState().showLibrary();
};
