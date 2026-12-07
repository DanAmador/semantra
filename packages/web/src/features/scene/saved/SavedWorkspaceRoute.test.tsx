// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: false }));

const m = vi.hoisted(() => ({
  load: vi.fn(),
  open: vi.fn(),
  restoreCopies: vi.fn(),
}));

vi.mock("@/features/saved-workspaces/savedWorkspaceApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/saved-workspaces/savedWorkspaceApi")>()),
  loadSavedWorkspace: m.load,
  readSavedWorkspaceFile: vi.fn(),
}));
vi.mock("./openWorkspaceDoc", () => ({ openWorkspaceDoc: m.open }));
vi.mock("./datasetCopies", () => ({ restoreDatasetCopies: m.restoreCopies }));
vi.mock("@/features/scene/SceneRoute", () => ({ SceneRoute: () => <div>the Scene</div> }));

import { SavedWorkspaceRoute } from "./SavedWorkspaceRoute";

import { SavedWorkspaceError } from "@/features/saved-workspaces/savedWorkspaceApi";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";

const DOC = { version: 1, sources: [], namedQueries: [] };

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/w/:id" element={<SavedWorkspaceRoute />} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  m.load.mockReset().mockResolvedValue({ id: "w1", name: "Bridges", updatedAt: "x", doc: DOC, datasets: [] });
  m.open.mockReset().mockResolvedValue(undefined);
  m.restoreCopies.mockReset().mockResolvedValue(undefined);
  useSceneSessionStore.setState({ savedWorkspace: null, sceneOpen: false, dirty: false });
});
afterEach(cleanup);

describe("SavedWorkspaceRoute", () => {
  it("opens a Workspace by id: loads it, puts it in the Scene, records it as the one a Save overwrites", async () => {
    renderAt("/w/w1");
    expect(screen.getByText("Opening Workspace…")).toBeTruthy();
    expect(await screen.findByText("the Scene")).toBeTruthy();
    expect(m.load).toHaveBeenCalledWith("w1");
    expect(m.open).toHaveBeenCalledWith(DOC);
    expect(useSceneSessionStore.getState().savedWorkspace).toEqual({ id: "w1", name: "Bridges" });
  });

  it("shows the error and a way back when the Workspace cannot be found", async () => {
    m.load.mockRejectedValue(new SavedWorkspaceError("not-found", "gone"));
    renderAt("/w/w1");
    expect(await screen.findByText(/couldn't be found/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Your Workspaces" }).getAttribute("href")).toBe("/workspaces");
    expect(useSceneSessionStore.getState().savedWorkspace).toBeNull();
  });

  it("has the header and a Back link while opening, and on error offers Retry", async () => {
    m.load.mockRejectedValueOnce(new SavedWorkspaceError("not-found", "gone"));
    renderAt("/w/w1");
    expect(screen.getByRole("status", { name: "Opening Workspace" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to Workspaces" }).getAttribute("href")).toBe("/workspaces");
    expect(screen.getByRole("banner")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByText("the Scene")).toBeTruthy();
    expect(m.load).toHaveBeenCalledTimes(2);
  });

  it("keeps the Scene as it was when it already holds this Workspace", async () => {
    useSceneSessionStore.setState({ savedWorkspace: { id: "w1", name: "Bridges" }, sceneOpen: true });
    renderAt("/w/w1");
    expect(await screen.findByText("the Scene")).toBeTruthy();
    await waitFor(() => expect(m.load).not.toHaveBeenCalled());
    expect(m.open).not.toHaveBeenCalled();
  });

  it("asks before replacing a changed Scene; Cancel keeps it and loads nothing", async () => {
    useSceneSessionStore.setState({ savedWorkspace: { id: "w0", name: "Old" }, sceneOpen: true, dirty: true });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderAt("/w/w1");
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(m.load).not.toHaveBeenCalled();
    expect(useSceneSessionStore.getState().savedWorkspace).toEqual({ id: "w0", name: "Old" });
    expect(useSceneSessionStore.getState().dirty).toBe(true);
    confirm.mockRestore();
  });

  it("opens the other Workspace when the warning is accepted, and the Scene is then clean", async () => {
    useSceneSessionStore.setState({ savedWorkspace: { id: "w0", name: "Old" }, sceneOpen: true, dirty: true });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    renderAt("/w/w1");
    expect(await screen.findByText("the Scene")).toBeTruthy();
    expect(m.load).toHaveBeenCalledWith("w1");
    expect(useSceneSessionStore.getState().dirty).toBe(false);
    confirm.mockRestore();
  });

  it("does not ask after a Save", async () => {
    useSceneSessionStore.setState({ savedWorkspace: { id: "w0", name: "Old" }, sceneOpen: true, dirty: false });
    const confirm = vi.spyOn(window, "confirm");
    renderAt("/w/w1");
    expect(await screen.findByText("the Scene")).toBeTruthy();
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockRestore();
  });
});
