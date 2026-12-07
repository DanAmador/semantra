// @vitest-environment jsdom
import { act, cleanup, render as renderBare, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), loading: vi.fn() }),
}));

import { SceneDatasetDropTarget } from "./SceneDatasetDropTarget";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { DatasetsPanel } from "@/features/datasets/drawer/DatasetsPanel";
import { ConnectorLibraryPanel } from "@/features/datasets/library/ConnectorLibraryPanel";
import { useDockStore } from "@/features/scene/dock/dockStore";
import { panelElementId } from "@/features/scene/dock/panelIds";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { JobsPopup } from "@/features/scene/ui/JobsPopup";
import { queryClient } from "@/shared/api/queryClient";
import { useLocalJobStore } from "@/shared/jobs/useLocalJobStore";

const render = (ui: ReactElement) => renderBare(ui, { wrapper: MemoryRouter });

const fileDragEvent = (type: string, files: File[] = []) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], files, dropEffect: "none" } });
  return event;
};

const dragIn = () =>
  act(async () => {
    window.dispatchEvent(fileDragEvent("dragenter"));
  });

const dropBroken = () =>
  act(async () => {
    window.dispatchEvent(fileDragEvent("dragenter"));
    window.dispatchEvent(fileDragEvent("drop", [new File(["{ not json"], "broken.json", { type: "application/json" })]));
  });

const rect = (left: number, top: number, right: number, bottom: number): DOMRect =>
  ({ left, top, right, bottom, x: left, y: top, width: right - left, height: bottom - top, toJSON: () => ({}) }) as DOMRect;

/**
 * Lays the docked page out as a browser would, for what the overlay measures: the Scene's frame
 * (the element marked `data-frame`) is `frame`, and the Datasets Panel's section is `datasets`.
 */
const layOut = (frame: DOMRect, datasets: DOMRect) =>
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.hasAttribute("data-frame")) return frame;
    if (this.id === panelElementId("datasets")) return datasets;
    return rect(0, 0, 0, 0);
  });

const overlay = () => screen.getByText("Drop a graph file or a folder to explore it").closest("[data-drop-overlay]") as HTMLElement;

/** The Scene, with the drop target over it, and the Panels the dock shows (each in the section `PanelContent` frames it in). */
const Page = ({ library = true }: { library?: boolean }) => (
  <>
    <div data-frame="">
      <SceneDatasetDropTarget />
    </div>
    <section id={panelElementId("datasets")}>
      <DatasetsPanel />
    </section>
    {library ? (
      <section id={panelElementId("connector-library")}>
        <ConnectorLibraryPanel />
      </section>
    ) : null}
  </>
);

/** The dock shows these Panels (they are what `usePanelVisible` reads when docked). */
const dockShows = (...ids: string[]) => useDockStore.setState({ openPanelIds: ids, visiblePanelIds: ids });

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
  useLocalJobStore.getState().clearAll();
  useSceneSessionStore.getState().showScene();
  useDatasetsDrawerStore.setState({ open: true, face: "scene", openedSourceId: null });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  dockShows();
});

describe("SceneDatasetDropTarget in the docked shell", () => {
  it("leaves a Datasets Panel floated over the Scene uncovered: the overlay covers the Scene right of it", async () => {
    dockShows("datasets");
    layOut(rect(0, 0, 1280, 800), rect(16, 120, 408, 640));
    render(<Page library={false} />);
    await dragIn();
    expect(overlay().style.left).toBe("408px");
    expect(overlay().style.bottom).toBe("");
  });

  it("takes nothing from the Scene for a Panel docked beside it, which is not over it", async () => {
    dockShows("datasets");
    layOut(rect(340, 0, 1280, 800), rect(0, 0, 340, 800));
    render(<Page library={false} />);
    await dragIn();
    expect(overlay().style.left).toBe("");
  });

  it("covers the whole Scene while no Datasets Panel is showing", async () => {
    dockShows();
    layOut(rect(0, 0, 1280, 800), rect(16, 120, 408, 640));
    render(<Page />);
    await dragIn();
    expect(overlay().style.left).toBe("");
  });

  it("opens a Panel the dock itself showed, whatever the drawer store says", async () => {
    // The person opened the Panel from the Panels menu: the drawer store was never written.
    dockShows("datasets");
    useDatasetsDrawerStore.setState({ open: false });
    layOut(rect(0, 0, 1280, 800), rect(16, 120, 408, 640));
    render(<Page library={false} />);
    await dragIn();
    expect(overlay().style.left).toBe("408px");
  });

  it("puts a failed drop's message in no Panel, whichever are open: the jobs popup tells it (081)", async () => {
    dockShows("datasets", "connector-library");
    render(
      <>
        <Page />
        <JobsPopup />
      </>,
    );
    await dropBroken();

    const popup = await screen.findByRole("status", { name: "Imports" });
    expect(popup.textContent).toContain('"broken.json"');
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getAllByText(/This file is not valid JSON/)).toHaveLength(1);
  });
});
