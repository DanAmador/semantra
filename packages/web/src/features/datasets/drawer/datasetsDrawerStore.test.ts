import { beforeEach, describe, expect, it } from "vitest";

import { useDatasetsDrawerStore } from "./datasetsDrawerStore";

describe("useDatasetsDrawerStore", () => {
  beforeEach(() =>
    useDatasetsDrawerStore.setState({
      open: false,
      face: "scene",
      openedSourceId: null,
      openedEntryId: null,
      libraryPaneDismissed: false,
      markedSourceIds: [],
      picks: 0,
    }),
  );

  it("opens the drawer on one Dataset", () => {
    useDatasetsDrawerStore.getState().openDataset("engine");
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ open: true, openedSourceId: "engine" });
  });

  it("toggles a row: opening one closes the other, and a second toggle closes it", () => {
    const { toggleDataset } = useDatasetsDrawerStore.getState();
    toggleDataset("engine");
    expect(useDatasetsDrawerStore.getState().openedSourceId).toBe("engine");
    toggleDataset("wd-1");
    expect(useDatasetsDrawerStore.getState().openedSourceId).toBe("wd-1");
    toggleDataset("wd-1");
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ open: true, openedSourceId: null });
  });

  it("closes and keeps the last open row for next time", () => {
    useDatasetsDrawerStore.getState().openDataset("engine");
    useDatasetsDrawerStore.getState().setOpen(false);
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ open: false, openedSourceId: "engine" });
  });

  it("keeps a pane per face (#195): a Dataset's on In the Scene, an entry's on Library", () => {
    const { openDataset, openEntry, setFace, closePane } = useDatasetsDrawerStore.getState();
    openDataset("engine");
    openEntry("connector:graphify");
    expect(useDatasetsDrawerStore.getState()).toMatchObject({
      open: true,
      face: "library",
      openedSourceId: "engine",
      openedEntryId: "connector:graphify",
    });
    // Closing the pane closes the one of the face that is showing.
    closePane();
    expect(useDatasetsDrawerStore.getState()).toMatchObject({
      face: "library",
      openedSourceId: "engine",
      openedEntryId: null,
      libraryPaneDismissed: true,
    });
    setFace("scene");
    closePane();
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ face: "scene", openedSourceId: null });
  });

  it("closes the pane of the face a Panel names, whichever face the store shows (both Panels can be open)", () => {
    const { openDataset, openEntry, closePane } = useDatasetsDrawerStore.getState();
    openDataset("engine");
    openEntry("connector:graphify");
    closePane("scene");
    expect(useDatasetsDrawerStore.getState()).toMatchObject({
      face: "library",
      openedSourceId: null,
      openedEntryId: "connector:graphify",
    });
  });

  it("opens the drawer on a Dataset on the In the Scene face, whichever face was showing", () => {
    useDatasetsDrawerStore.getState().openEntry("connector:graphify");
    useDatasetsDrawerStore.getState().openDataset("engine");
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ open: true, face: "scene", openedSourceId: "engine" });
    // Picking a Dataset's row from the Library face's state goes to In the Scene too.
    useDatasetsDrawerStore.getState().setFace("library");
    useDatasetsDrawerStore.getState().toggleDataset("engine");
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ face: "scene", openedSourceId: "engine" });
  });

  it("shows the Library face without picking an entry: only a person's pick is kept", () => {
    const { showLibrary, openEntry, closePane, setFace } = useDatasetsDrawerStore.getState();
    showLibrary();
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ face: "library", openedEntryId: null, libraryPaneDismissed: false });
    openEntry("connector:wikidata");
    setFace("scene");
    showLibrary();
    expect(useDatasetsDrawerStore.getState().openedEntryId).toBe("connector:wikidata");
    // Closed by the person, the Library's pane stays shut until the face is shown again or an entry is picked.
    closePane();
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ openedEntryId: null, libraryPaneDismissed: true });
    showLibrary();
    expect(useDatasetsDrawerStore.getState().libraryPaneDismissed).toBe(false);
    closePane();
    openEntry("connector:graphify");
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ openedEntryId: "connector:graphify", libraryPaneDismissed: false });
  });

  it("counts a pick when a row or a Dataset's link opens a pane, and none when one is shown or closed", () => {
    const { toggleDataset, openEntry, showLibrary, openDataset, revealDatasets } = useDatasetsDrawerStore.getState();
    const picks = () => useDatasetsDrawerStore.getState().picks;
    toggleDataset("engine");
    expect(picks()).toBe(1);
    toggleDataset("engine");
    expect(picks()).toBe(1);
    openEntry("connector:graphify");
    expect(picks()).toBe(2);
    showLibrary();
    expect(picks()).toBe(2);
    // A Dataset's link (the other face's, the strip's chip) is a pick: the Datasets face takes the
    // keyboard to its pane even while the Panel it came from stays mounted.
    openDataset("engine");
    expect(picks()).toBe(3);
    revealDatasets(["wd-1"]);
    expect(picks()).toBe(3);
  });

  describe("showing where an import landed", () => {
    it("opens the drawer on In the Scene with the row marked, and no pane", () => {
      useDatasetsDrawerStore.getState().revealDatasets(["engine"]);
      expect(useDatasetsDrawerStore.getState()).toMatchObject({
        open: true,
        face: "scene",
        markedSourceIds: ["engine"],
        openedSourceId: null,
      });
    });

    it("leaves the pane a person has open as it is, whichever Dataset it is on", () => {
      const { toggleDataset, revealDatasets } = useDatasetsDrawerStore.getState();
      toggleDataset("engine");
      revealDatasets(["wd-1"]);
      expect(useDatasetsDrawerStore.getState()).toMatchObject({ openedSourceId: "engine", markedSourceIds: ["wd-1"] });
      revealDatasets(["engine"]);
      expect(useDatasetsDrawerStore.getState()).toMatchObject({ openedSourceId: "engine", markedSourceIds: ["engine"] });
    });

    it("does not bring back a pane kept from before the drawer closed, or from behind the Library face", () => {
      const { toggleDataset, setOpen, revealDatasets, openEntry } = useDatasetsDrawerStore.getState();
      toggleDataset("engine");
      setOpen(false);
      revealDatasets(["engine"]);
      expect(useDatasetsDrawerStore.getState()).toMatchObject({ open: true, openedSourceId: null, markedSourceIds: ["engine"] });
      toggleDataset("engine");
      openEntry("connector:graphify");
      revealDatasets(["wd-1"]);
      // The entry stays picked on its own face; the In the Scene face shows no pane.
      expect(useDatasetsDrawerStore.getState()).toMatchObject({
        face: "scene",
        openedSourceId: null,
        openedEntryId: "connector:graphify",
      });
    });

    it("drops the mark when a row is picked, and when the drawer closes", () => {
      const { revealDatasets, toggleDataset, setOpen, openDataset } = useDatasetsDrawerStore.getState();
      revealDatasets(["engine"]);
      toggleDataset("wd-1");
      expect(useDatasetsDrawerStore.getState().markedSourceIds).toEqual([]);
      revealDatasets(["engine"]);
      setOpen(false);
      expect(useDatasetsDrawerStore.getState().markedSourceIds).toEqual([]);
      revealDatasets(["engine"]);
      openDataset("engine");
      expect(useDatasetsDrawerStore.getState()).toMatchObject({ markedSourceIds: [], openedSourceId: "engine" });
    });
  });

  it("forgets a pane whose Dataset or entry is gone, without calling it closed by the person", () => {
    const { toggleDataset, openEntry, forgetPane } = useDatasetsDrawerStore.getState();
    toggleDataset("engine");
    forgetPane("scene");
    expect(useDatasetsDrawerStore.getState().openedSourceId).toBeNull();
    openEntry("mapping:saved:gone");
    forgetPane("library");
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ openedEntryId: null, libraryPaneDismissed: false });
  });
});
