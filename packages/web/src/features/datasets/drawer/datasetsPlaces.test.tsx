// @vitest-environment jsdom
import { act, cleanup, render as renderBare } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DATASETS_PANE_ID, useDatasetsDrawerStore } from "./datasetsDrawerStore";
import { DatasetsPanel } from "./DatasetsPanel";
import { facePaneIds, faceRootIds, findFacePanes, findFaceRoots } from "./datasetsPlaces";
import { panelPaneId } from "./paneId";

// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { ConnectorLibraryPanel } from "@/features/datasets/library/ConnectorLibraryPanel";
import { useDockStore } from "@/features/scene/dock/dockStore";
import { panelElementId } from "@/features/scene/dock/panelIds";

const render = (ui: ReactElement, container?: HTMLElement) => renderBare(ui, { wrapper: MemoryRouter, container });

/** A Panel as `PanelContent` frames it: a section with the Panel's element id. */
const framed = (id: "datasets" | "connector-library", body: ReactElement) => <section id={panelElementId(id)}>{body}</section>;

const fakeDockWith = (...elements: HTMLElement[]) =>
  useDockStore.setState({ api: { groups: elements.map((element) => ({ element })) } as never });

beforeEach(() => {
  useSceneDataSourceStore.getState().clearAll();
  useDatasetsDrawerStore.setState({
    open: true,
    face: "scene",
    openedSourceId: null,
    openedEntryId: null,
    libraryPaneDismissed: false,
    markedSourceIds: [],
    picks: 0,
  });
  act(() => {
    useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata");
  });
});

afterEach(() => {
  cleanup();
  useDockStore.setState({ api: null });
});

describe("where the Datasets face is shown", () => {
  it("names a Panel's root and pane with the helpers the Panels use, and a pane with no id of its own", () => {
    expect(faceRootIds("scene")).toEqual(["semantra-panel-datasets"]);
    expect(facePaneIds("scene")).toEqual([DATASETS_PANE_ID, "semantra-panel-datasets-pane"]);
    expect(faceRootIds("library")).toEqual(["semantra-panel-connector-library"]);
    expect(facePaneIds("library")).toEqual([DATASETS_PANE_ID, panelPaneId("connector-library")]);
  });

  it("finds the Datasets Panel's root and its open pane, and not the Library Panel's", () => {
    render(
      <>
        {framed("datasets", <DatasetsPanel />)}
        {framed("connector-library", <ConnectorLibraryPanel />)}
      </>,
    );
    act(() => useDatasetsDrawerStore.getState().toggleDataset("wd-1"));

    const [pane] = findFacePanes("scene");
    expect(pane?.id).toBe(panelPaneId("datasets"));
    expect(pane?.getAttribute("data-pane")).toBe("push");
    expect(findFaceRoots("scene").map((root) => root.id)).toEqual([panelElementId("datasets")]);
    expect(findFaceRoots("library").map((root) => root.id)).toEqual([panelElementId("connector-library")]);
    // The Library Panel has no pane open.
    expect(findFacePanes("library")).toEqual([]);
  });

  it("with no face named, finds both Panels' roots, the face the store shows first", () => {
    render(
      <>
        {framed("datasets", <DatasetsPanel />)}
        {framed("connector-library", <ConnectorLibraryPanel />)}
      </>,
    );
    expect(findFaceRoots().map((root) => root.id)).toEqual([panelElementId("datasets"), panelElementId("connector-library")]);
    act(() => useDatasetsDrawerStore.setState({ face: "library" }));
    expect(findFaceRoots().map((root) => root.id)).toEqual([panelElementId("connector-library"), panelElementId("datasets")]);
  });

  it("finds a popped-out Panel's pane in the window that holds it, and none in the app's own document", () => {
    const popout = document.implementation.createHTMLDocument("popout");
    const host = popout.createElement("div");
    popout.body.appendChild(host);
    fakeDockWith(host);
    render(framed("datasets", <DatasetsPanel />), host);
    act(() => useDatasetsDrawerStore.getState().toggleDataset("wd-1"));

    expect(document.getElementById(panelPaneId("datasets"))).toBeNull();
    const [pane] = findFacePanes("scene");
    expect(pane?.id).toBe(panelPaneId("datasets"));
    expect(pane?.ownerDocument).toBe(popout);
    expect(findFaceRoots("scene")[0]?.ownerDocument).toBe(popout);
  });

  it("finds nothing while no Panel (or drawer) shows the face", () => {
    expect(findFaceRoots()).toEqual([]);
    expect(findFacePanes()).toEqual([]);
  });
});
