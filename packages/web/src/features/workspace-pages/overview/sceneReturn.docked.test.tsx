// @vitest-environment jsdom
import { act, cleanup, waitFor } from "@testing-library/react";
import type { MouseEvent } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The seam is the thing under test: every open goes through `openPanel`.
vi.mock("@/features/scene/dock/panelCommands", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/scene/dock/panelCommands")>();
  return { ...actual, openPanel: vi.fn() };
});

import { showDatasetInScene, showLibraryInScene, showMappingInScene, showQueriesInScene } from "./sceneReturn";

import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { openEntryInScene } from "@/features/connectors-page/openEntryInScene";
import { DATASETS_BUTTON_ID, useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { panelPaneId } from "@/features/datasets/drawer/paneId";
import { useDockStore } from "@/features/scene/dock/dockStore";
import { openPanel } from "@/features/scene/dock/panelCommands";
import { panelElementId } from "@/features/scene/dock/panelIds";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { publishSceneShown } from "@/features/shell/workbench/focusInScene";

const click = { button: 0, defaultPrevented: false, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false } as MouseEvent;

/** A popped-out window's document, holding `html` in its body, handed to the dock as one of its groups. */
const popout = (html: string): Document => {
  const doc = document.implementation.createHTMLDocument("popout");
  doc.body.innerHTML = html;
  useDockStore.setState({ api: { groups: [{ element: doc.body }] } as never });
  return doc;
};

let focus: ReturnType<typeof vi.spyOn>;
const focused = () => focus.mock.contexts as HTMLElement[];

beforeEach(() => {
  vi.mocked(openPanel).mockClear();
  useDatasetsDrawerStore.setState({ open: false, face: "scene", openedSourceId: null, openedEntryId: null, picks: 0 });
  useSceneDataSourceStore.getState().clearAll();
  useSceneSessionStore.setState({ sceneOpen: true, sceneVisible: true });
  focus = vi.spyOn(HTMLElement.prototype, "focus");
});

afterEach(() => {
  cleanup();
  focus.mockRestore();
  useDockStore.setState({ api: null });
});

describe("the ways back to the Scene", () => {
  // Ticket 073: the query bar is gone, so Queries opens the Scene Queries Panel, as the strip's toggle
  // does, and puts focus in it by the Panel's own id (a popped-out Panel's document included).
  it("Queries opens the Scene Queries Panel and puts focus in it", async () => {
    const doc = popout(`<section id="${panelElementId("hierarchy-explorer")}"><input id="filter" aria-label="Filter queries" /></section>`);
    showQueriesInScene(click);
    expect(openPanel).toHaveBeenCalledWith("hierarchy-explorer");
    await waitFor(() => expect(focused()).toContain(doc.getElementById("filter")));
  });

  it("Queries leaves focus on the Workspace menu button when the Panel never draws", async () => {
    const line = document.createElement("button");
    line.id = DATASETS_BUTTON_ID;
    document.body.append(line);
    showQueriesInScene(click);
    await waitFor(() => expect(focused()).toContain(line), { timeout: 2000 });
    line.remove();
  });

  it("opens the Datasets Panel on the Dataset, and puts focus in it by the Panel's own id", async () => {
    useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata");
    const doc = popout(`<section id="${panelElementId("datasets")}"><button id="row">Wikidata</button></section>`);
    showDatasetInScene("wd-1")(click);
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ open: true, face: "scene", openedSourceId: "wd-1" });
    await waitFor(() => expect(focused()).toContain(doc.getElementById("row")));
  });

  it("puts focus on the Dataset's pane in the Panel, which has its own pane id, for the Mapping", async () => {
    useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata");
    const doc = popout(
      `<section id="${panelElementId("datasets")}"><div id="${panelPaneId("datasets")}" tabindex="-1" data-pane="push"></div></section>`,
    );
    showMappingInScene("wd-1")(click);
    await waitFor(() => expect(focused()).toContain(doc.getElementById(panelPaneId("datasets"))));
  });

  it("puts focus in the Connector library Panel for the Library way back", async () => {
    const doc = popout(`<section id="${panelElementId("connector-library")}"><button id="entry">Graphify</button></section>`);
    showLibraryInScene(click);
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ open: true, face: "library" });
    await waitFor(() => expect(focused()).toContain(doc.getElementById("entry")));
  });

  it("holds focus on the Library Panel's pane for 'Use it in the Scene' from a Connector's page", async () => {
    const doc = popout(
      `<section id="${panelElementId("connector-library")}"><div id="${panelPaneId("connector-library")}" tabindex="-1"></div></section>`,
    );
    act(() => openEntryInScene("connector:graphify"));
    expect(useDatasetsDrawerStore.getState()).toMatchObject({ open: true, face: "library", openedEntryId: "connector:graphify" });
    await waitFor(() => expect(focused()).toContain(doc.getElementById(panelPaneId("connector-library"))));
  });
});

describe("the ways back wait for the Scene, not a timer", () => {
  it("opens the Dataset and focuses it only after a Scene that shows a second late", async () => {
    vi.useFakeTimers();
    try {
      useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata");
      publishSceneShown(false);
      showDatasetInScene("wd-1")(click);
      await vi.advanceTimersByTimeAsync(900);
      expect(useDatasetsDrawerStore.getState().openedSourceId).toBeNull();
      popout(`<section id="${panelElementId("datasets")}"><button id="row">Wikidata</button></section>`);
      await vi.advanceTimersByTimeAsync(200);
      publishSceneShown(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(useDatasetsDrawerStore.getState()).toMatchObject({ open: true, openedSourceId: "wd-1" });
      await vi.advanceTimersByTimeAsync(10);
      expect(focused().map((el) => el.id)).toContain("row");
    } finally {
      publishSceneShown(true);
      vi.useRealTimers();
    }
  });
});
