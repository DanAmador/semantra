import { beforeEach, describe, expect, it } from "vitest";

import { useDatasetsDrawerStore } from "./datasetsDrawerStore";
import { openLibraryInScene } from "./openLibraryInScene";

beforeEach(() => {
  useDatasetsDrawerStore.setState({
    open: false,
    face: "scene",
    openedSourceId: null,
    openedEntryId: null,
    libraryPaneDismissed: false,
  });
});

// #204: the Workspace overview's "See what can be added" opens the drawer where the drawer's own link does.
describe("openLibraryInScene", () => {
  it("opens the drawer on its Library face", () => {
    openLibraryInScene();
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ open: true, face: "library" });
  });

  it("turns an open drawer to the Library, and leaves the In the Scene face's pane as it was", () => {
    useDatasetsDrawerStore.getState().openDataset("engine");
    openLibraryInScene();
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ open: true, face: "library", openedSourceId: "engine" });
  });

  it("lets a pane closed on the Library show again, as the drawer's own link to the Library does", () => {
    useDatasetsDrawerStore.setState({ face: "library", libraryPaneDismissed: true });
    openLibraryInScene();
    expect(useDatasetsDrawerStore.getState().libraryPaneDismissed).toBe(false);
  });
});
