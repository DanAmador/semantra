// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { Link, MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), loading: vi.fn() }),
}));
vi.mock("@/shared/auth/AuthProvider", () => ({ useAuth: () => ({ session: null }) }));
// The Scene's layer, cut down to what a way back puts focus on: the Scene card's Workspace line
// (the real one); the phone sheet's route of the Panel seam, which needs no dockview (its open tabs
// are the open Panels); while the sheet holds Scene Queries, that Panel's root with its filter; and
// while the drawer store asks for the Datasets Panel (as the drawer bridge opens it), that
// Panel's root, which does not take focus by itself, as one left open behind the page does not.
vi.mock("@/features/scene/PersistentSceneShell", async () => {
  const { useEffect: useMountEffect } = await import("react");
  const { DATASETS_BUTTON_ID, useDatasetsDrawerStore } = await import("@/features/datasets/drawer/datasetsDrawerStore");
  const { WorkspaceLine } = await import("@/features/shell/brand/WorkspaceLine");
  const { usePhoneSheetStore } = await import("@/features/scene/dock/phone/phoneSheetStore");
  const { panelElementId } = await import("@/features/scene/dock/panelIds");
  const PersistentSceneShell = () => {
    useMountEffect(() => usePhoneSheetStore.getState().setMounted(true), []);
    return (
      <div data-testid="scene-shell">
        <button id={DATASETS_BUTTON_ID} type="button">
          Workspace menu
        </button>
        <WorkspaceLine />
        {usePhoneSheetStore((state) => state.tabs.includes("hierarchy-explorer")) ? (
          <section id={panelElementId("hierarchy-explorer")} aria-label="Scene Queries">
            <input aria-label="Filter queries" />
          </section>
        ) : null}
        {useDatasetsDrawerStore((state) => state.open) ? (
          <section id={panelElementId("datasets")} tabIndex={-1} aria-label="Datasets">
            <button type="button">Close</button>
          </section>
        ) : null}
      </div>
    );
  };
  return { PersistentSceneShell };
});
vi.mock("@/shared/ui/primitives/sonner", () => ({ Toaster: () => null }));
vi.mock("@/features/scene/persistence/staticWorkspacePersistence", () => ({
  markStaticWorkspaceHealthy: () => {},
  startStaticWorkspaceAutosave: () => {},
}));

import { WorkspaceOverviewPage } from "./WorkspaceOverviewPage";

import { AppShell } from "@/app/AppShell";
import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { importGraphFile } from "@/features/datasets/model/importGraph";
import { usePhoneSheetStore } from "@/features/scene/dock/phone/phoneSheetStore";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";

/**
 * The Workspace overview under the app's real layout (#204): the Scene's layer parked behind the
 * page, and what each way back does to the address, to the Scene and to focus.
 */

const GRAPH_JSON = JSON.stringify({
  nodes: [
    { id: "a", label: "Alpha", file_type: "code", community: 0, community_name: "Core" },
    { id: "b", label: "Beta", file_type: "code", community: 0, community_name: "Core" },
  ],
  links: [{ source: "a", target: "b", relation: "calls", confidence: "EXTRACTED" }],
});

/** As the real Scene route: shows the Scene while it is mounted, hides it after. */
const SceneRoute = () => {
  const { showScene, hideScene } = useSceneSessionStore();
  useEffect(() => {
    showScene();
    return () => hideScene();
  }, [showScene, hideScene]);
  return null;
};

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;

/** Goes to the overview as the address bar does, for a test that is not about the way there. */
const toOverview = () => fireEvent.click(screen.getByRole("link", { name: "go to the overview" }));

const renderApp = (at: string) =>
  render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/scene" element={<SceneRoute />} />
          <Route path="/shared/:slug" element={<SceneRoute />} />
          <Route path="/workspace" element={<WorkspaceOverviewPage />} />
        </Route>
      </Routes>
      <Where />
      <Link to="/workspace">go to the overview</Link>
    </MemoryRouter>,
  );

const where = () => screen.getByTestId("where").textContent;
const sceneLayer = () => screen.getByTestId("scene-shell").closest("main")!;
const workspaceLine = () => screen.getByRole("button", { name: "Workspace menu" });

/** A file drag as the browser delivers it: `types` includes "Files". */
const fileDragEvent = (type: string, files: File[] = []) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], files, dropEffect: "none" } });
  return event;
};

const sheet = usePhoneSheetStore.getState();
const session = useSceneSessionStore.getState();

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  useSequenceStore.getState().setSequences([]);
  useDatasetsDrawerStore.setState({ open: false, face: "scene", openedSourceId: null, openedEntryId: null });
  usePhoneSheetStore.setState(sheet, true);
  useSceneSessionStore.setState(session, true);
});

afterEach(cleanup);

describe("the Workspace overview under the app's layout (#204)", () => {
  it("goes from the Scene card's Workspace line to the page, and Back puts focus on that line again", async () => {
    renderApp("/scene");
    await act(() => importGraphFile({ name: "tiny.graph.json", text: GRAPH_JSON }));

    fireEvent.click(screen.getByRole("link", { name: /^Workspace/ }));
    expect(where()).toBe("/workspace");
    // The page's own code has arrived once the Dataset's card is there.
    expect(await screen.findByRole("group", { name: "tiny" }, { timeout: 5000 })).toBeTruthy();
    const back = screen.getByRole("link", { name: "Back to the Scene" });
    // The Scene is parked: alive, out of reach.
    expect(sceneLayer().hasAttribute("inert")).toBe(true);

    fireEvent.click(back);
    expect(where()).toBe("/scene");
    expect(sceneLayer().hasAttribute("inert")).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(workspaceLine()));
  });

  // Review 10: a shared Scene's fork is "this browser's Workspace" too, and every way back from
  // its overview returns to the share's own address.
  it("goes back to the shared Scene it was opened over, not to a fresh /scene", async () => {
    renderApp("/shared/abc123");
    await act(() => importGraphFile({ name: "tiny.graph.json", text: GRAPH_JSON }));
    toOverview();

    expect(await screen.findByRole("group", { name: "tiny" }, { timeout: 5000 })).toBeTruthy();
    const back = screen.getByRole("link", { name: "Back to the Scene" });
    expect(back.getAttribute("href")).toBe("/shared/abc123");
    fireEvent.click(back);
    expect(where()).toBe("/shared/abc123");
    expect(useSceneSessionStore.getState()).toMatchObject({ sceneOpen: true, sceneVisible: true });
    await waitFor(() => expect(document.activeElement).toBe(workspaceLine()));
  });

  // Ticket 073: the query bar is gone; the Queries figure opens the Scene Queries Panel, focus in it.
  it("opens the Scene Queries Panel from the Queries figure, on the Scene's own address, with focus in it", async () => {
    renderApp("/shared/abc123");
    await act(() => importGraphFile({ name: "tiny.graph.json", text: GRAPH_JSON }));
    expect(screen.queryByRole("textbox", { name: "Filter queries" })).toBeNull();
    toOverview();

    fireEvent.click(await screen.findByRole("link", { name: /1 Query/ }));
    expect(where()).toBe("/shared/abc123");
    const filter = await screen.findByRole("textbox", { name: "Filter queries" });
    await waitFor(() => expect(document.activeElement).toBe(filter));
  });

  it("puts focus on the Workspace line from the Timelines figure when the Timeline Panel does not draw (no dock here)", async () => {
    renderApp("/scene");
    await act(() => importGraphFile({ name: "tiny.graph.json", text: GRAPH_JSON }));
    act(() => useSequenceStore.getState().setSequences([{ id: "s1", title: "Walk", blocks: [{ id: "b1", enables: [] }] }]));
    toOverview();

    fireEvent.click(await screen.findByRole("link", { name: /1 Timeline/ }));
    expect(where()).toBe("/scene");
    // It waits about a second for the Panel before it settles for the line.
    await waitFor(() => expect(document.activeElement).toBe(workspaceLine()), { timeout: 4000 });
  });

  it("puts focus on the Datasets Panel from Open on a card, one left open behind the page included", async () => {
    renderApp("/scene");
    const tiny = await act(() => importGraphFile({ name: "tiny.graph.json", text: GRAPH_JSON }));
    // The Panel is open when the person leaves for the page, so it does not open again.
    act(() => useDatasetsDrawerStore.getState().setOpen(true));
    toOverview();

    fireEvent.click(await screen.findByRole("link", { name: "Open tiny in the Scene's Datasets" }));
    expect(where()).toBe("/scene");
    await waitFor(() => expect(useDatasetsDrawerStore.getState()).toMatchObject({ open: true, openedSourceId: tiny.sourceId }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("region", { name: "Datasets" })));
  });

  // Review 13: the layout's guard and the page's own drop zone both listen on the window. A file
  // let go anywhere on the page is still read, and none reaches the browser.
  it("reads a file dropped anywhere on the page, with the layout's guard on", async () => {
    renderApp("/scene");
    toOverview();
    // The page's own drop zone is there once the Add data card is.
    await screen.findByRole("link", { name: "See what can be added" });
    const header = screen.getByRole("link", { name: "Back to the Scene" }).closest("header")!;

    const over = fileDragEvent("dragover");
    header.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);

    const drop = fileDragEvent("drop", [new File([GRAPH_JSON], "dropped.graph.json")]);
    await act(async () => {
      header.dispatchEvent(drop);
    });
    expect(drop.defaultPrevented).toBe(true);
    expect(await screen.findByRole("group", { name: "dropped" })).toBeTruthy();
  });
});
