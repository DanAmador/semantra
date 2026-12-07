// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useDatasetsDrawerStore } from "./datasetsDrawerStore";
import { useDrawerPanelBridge } from "./useDrawerPanelBridge";

import { useDockStore } from "@/features/scene/dock/dockStore";
import { DRAWER_PANELS } from "@/features/scene/dock/panelRegistry";
import { usePhoneSheetStore } from "@/features/scene/dock/phone/phoneSheetStore";

/** Just enough of DockviewApi for the seam, with `setActive` watched and a close that syncs the store. */
const fakeApi = () => {
  const panels: { id: string; api: { isVisible: boolean; location: { type: string }; setActive: ReturnType<typeof vi.fn>; close: () => void } }[] = [];
  const api = {
    panels,
    getPanel: (id: string) => panels.find((panel) => panel.id === id),
    addPanel: vi.fn((options: { id: string }) => {
      const panel = {
        id: options.id,
        api: {
          isVisible: true,
          location: { type: "grid" },
          setActive: vi.fn(),
          close: () => {
            panels.splice(panels.indexOf(panel), 1);
            useDockStore.getState().syncFromApi();
          },
        },
      };
      panels.push(panel);
      useDockStore.getState().syncFromApi();
      return panel;
    }),
    getEdgeGroup: () => undefined,
  };
  return api;
};

let api: ReturnType<typeof fakeApi>;
const setActiveOf = (id: string) => api.getPanel(id)!.api.setActive;

beforeEach(() => {
  api = fakeApi();
  useDockStore.setState({
    api: api as never,
    panels: DRAWER_PANELS,
    openPanelIds: [],
    visiblePanelIds: [],
    pending: [],
  });
  useDatasetsDrawerStore.setState({
    open: false,
    face: "scene",
    openedSourceId: null,
    openedEntryId: null,
    libraryPaneDismissed: false,
    markedSourceIds: [],
    picks: 0,
  });
  usePhoneSheetStore.setState({ mounted: false, shown: false, tabs: [], active: null });
  renderHook(() => useDrawerPanelBridge());
});

afterEach(cleanup);

describe("useDrawerPanelBridge (R13)", () => {
  it("opens the Datasets Panel when an import reveals its Datasets", () => {
    act(() => useDatasetsDrawerStore.getState().revealDatasets(["a"]));
    expect(api.getPanel("datasets")).toBeDefined();
    expect(useDockStore.getState().openPanelIds).toEqual(["datasets"]);
  });

  it("brings the open Panel to the front on a second reveal, and on openDataset", () => {
    act(() => useDatasetsDrawerStore.getState().revealDatasets(["a"]));
    act(() => useDatasetsDrawerStore.getState().revealDatasets(["b"]));
    expect(setActiveOf("datasets")).toHaveBeenCalledTimes(1);
    act(() => useDatasetsDrawerStore.getState().openDataset("a"));
    expect(setActiveOf("datasets")).toHaveBeenCalledTimes(2);
  });

  it("opens the Connector library Panel on showLibrary while the drawer is open", () => {
    act(() => useDatasetsDrawerStore.getState().revealDatasets(["a"]));
    act(() => useDatasetsDrawerStore.getState().showLibrary());
    expect(api.getPanel("connector-library")).toBeDefined();
  });

  it("does nothing for a write that shows nothing, or while the drawer is shut", () => {
    act(() => useDatasetsDrawerStore.getState().closePane("library"));
    act(() => useDatasetsDrawerStore.getState().forgetPane("scene"));
    expect(api.addPanel).not.toHaveBeenCalled();
    act(() => useDatasetsDrawerStore.getState().setOpen(true));
    expect(api.addPanel).toHaveBeenCalledTimes(1);
  });

  // The top bar's button opens a Panel through the seam and leaves the store shut: a face switch
  // must ask for its Panel by itself.
  it("shows a face's Panel on setFace or showLibrary while the drawer is shut", () => {
    act(() => useDatasetsDrawerStore.getState().setFace("library"));
    expect(api.getPanel("connector-library")).toBeDefined();
    act(() => useDatasetsDrawerStore.getState().setOpen(false));
    act(() => api.getPanel("connector-library")!.api.close());
    act(() => useDatasetsDrawerStore.getState().showLibrary());
    expect(api.getPanel("connector-library")).toBeDefined();
  });

  // The store stays open while the Datasets Panel is, so the second ask changes no field but still
  // has to bring the Panel back.
  it("opens the Connector library Panel again on a second showLibrary after its Panel was closed", () => {
    act(() => useDatasetsDrawerStore.getState().revealDatasets(["a"]));
    act(() => useDatasetsDrawerStore.getState().showLibrary());
    expect(api.getPanel("connector-library")).toBeDefined();
    act(() => api.getPanel("connector-library")!.api.close());
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ open: true, face: "library" });
    act(() => useDatasetsDrawerStore.getState().showLibrary());
    expect(api.getPanel("connector-library")).toBeDefined();
  });

  it("opens a face's Panel again on a second setFace after its Panel was closed", () => {
    act(() => useDatasetsDrawerStore.getState().revealDatasets(["a"]));
    act(() => useDatasetsDrawerStore.getState().setFace("library"));
    act(() => api.getPanel("connector-library")!.api.close());
    act(() => useDatasetsDrawerStore.getState().setFace("library"));
    expect(api.getPanel("connector-library")).toBeDefined();
  });

  it("sets the store closed when the face's Panel closes, and a later reveal opens it again", () => {
    act(() => useDatasetsDrawerStore.getState().revealDatasets(["a"]));
    act(() => api.getPanel("datasets")!.api.close());
    expect(useDatasetsDrawerStore.getState().open).toBe(false);

    act(() => useDatasetsDrawerStore.getState().revealDatasets(["c"]));
    expect(useDatasetsDrawerStore.getState().open).toBe(true);
    expect(api.getPanel("datasets")).toBeDefined();
  });

  it("follows the Panels, not the face: close Library then Datasets, with a pick between", () => {
    act(() => useDatasetsDrawerStore.getState().revealDatasets(["a"]));
    act(() => useDatasetsDrawerStore.getState().showLibrary());
    expect(useDockStore.getState().openPanelIds).toEqual(["datasets", "connector-library"]);
    // The store shows the Library face; a person closes its Panel. Datasets is still open.
    act(() => api.getPanel("connector-library")!.api.close());
    expect(useDatasetsDrawerStore.getState().open).toBe(true);
    act(() => useDatasetsDrawerStore.getState().toggleDataset("a"));
    expect(useDatasetsDrawerStore.getState().face).toBe("scene");
    act(() => api.getPanel("datasets")!.api.close());
    expect(useDatasetsDrawerStore.getState().open).toBe(false);
    // Nothing is stale: the next intents open Panels again.
    act(() => useDatasetsDrawerStore.getState().showLibrary());
    act(() => useDatasetsDrawerStore.getState().setOpen(true));
    expect(api.getPanel("connector-library")).toBeDefined();
  });

  it("follows the Panels, not the face: close Datasets then Library, with a pick between", () => {
    act(() => useDatasetsDrawerStore.getState().revealDatasets(["a"]));
    act(() => useDatasetsDrawerStore.getState().showLibrary());
    act(() => api.getPanel("datasets")!.api.close());
    expect(useDatasetsDrawerStore.getState().open).toBe(true);
    act(() => useDatasetsDrawerStore.getState().openEntry("connector:graphify"));
    expect(useDatasetsDrawerStore.getState().face).toBe("library");
    act(() => api.getPanel("connector-library")!.api.close());
    expect(useDatasetsDrawerStore.getState().open).toBe(false);
    act(() => useDatasetsDrawerStore.getState().openDataset("a"));
    expect(api.getPanel("datasets")).toBeDefined();
    act(() => api.getPanel("datasets")!.api.close());
    // The same Dataset asked for again opens the Panel again.
    act(() => useDatasetsDrawerStore.getState().openDataset("a"));
    expect(api.getPanel("datasets")).toBeDefined();
  });

  it("forgets a pane whose Dataset or entry is gone, with no Panel mounted to do it", () => {
    act(() => useDatasetsDrawerStore.setState({ openedSourceId: "not-in-the-scene", openedEntryId: "no-such-entry" }));
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ openedSourceId: null, openedEntryId: null });
  });

  it("keeps the store open when the other face's Panel closes", () => {
    act(() => useDatasetsDrawerStore.getState().revealDatasets(["a"]));
    act(() => useDatasetsDrawerStore.getState().showLibrary());
    act(() => api.getPanel("datasets")!.api.close());
    expect(useDatasetsDrawerStore.getState().open).toBe(true);
    act(() => api.getPanel("connector-library")!.api.close());
    expect(useDatasetsDrawerStore.getState().open).toBe(false);
  });

  it("phone: shows the Datasets tab in the sheet, closes the store with the tab, and a later reveal opens it again", () => {
    act(() => usePhoneSheetStore.getState().setMounted(true));
    act(() => useDatasetsDrawerStore.getState().revealDatasets(["a"]));
    expect(usePhoneSheetStore.getState()).toMatchObject({ tabs: ["datasets"], active: "datasets", shown: true });
    expect(api.addPanel).not.toHaveBeenCalled();

    // Hiding the sheet keeps the tab, so the store stays open.
    act(() => usePhoneSheetStore.getState().hide());
    expect(useDatasetsDrawerStore.getState().open).toBe(true);

    act(() => usePhoneSheetStore.getState().close("datasets"));
    expect(useDatasetsDrawerStore.getState().open).toBe(false);

    act(() => useDatasetsDrawerStore.getState().revealDatasets(["c"]));
    expect(useDatasetsDrawerStore.getState().open).toBe(true);
    expect(usePhoneSheetStore.getState()).toMatchObject({ tabs: ["datasets"], shown: true });
  });
});
