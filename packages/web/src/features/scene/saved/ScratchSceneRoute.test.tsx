// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: false }));

const m = vi.hoisted(() => ({ open: vi.fn(), ask: vi.fn() }));

vi.mock("@/shared/ui/askToConfirm", () => ({ askToConfirm: m.ask }));
vi.mock("./openWorkspaceDoc", () => ({
  EMPTY_WORKSPACE_DOC: { version: 1, sources: [], namedQueries: [] },
  openWorkspaceDoc: m.open,
}));
vi.mock("@/features/scene/SceneRoute", () => ({ SceneRoute: () => <div>the Scene</div> }));

import { ScratchSceneRoute } from "./ScratchSceneRoute";

import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";

beforeEach(() => {
  m.ask.mockReset();
  m.open.mockReset().mockResolvedValue(undefined);
  useSceneSessionStore.setState({ savedWorkspace: null, originSlug: null, dirty: false } as never);
});
afterEach(cleanup);

describe("ScratchSceneRoute", () => {
  it("empties the Scene on /scene after a saved Workspace, so a Save cannot overwrite it", async () => {
    useSceneSessionStore.setState({ savedWorkspace: { id: "w1", name: "Bridges" } });
    render(<MemoryRouter><ScratchSceneRoute /></MemoryRouter>);
    expect(screen.queryByText("the Scene")).toBeNull();
    expect(await screen.findByText("the Scene")).toBeTruthy();
    expect(m.open).toHaveBeenCalledWith({ version: 1, sources: [], namedQueries: [] });
    expect(useSceneSessionStore.getState().savedWorkspace).toBeNull();
  });

  it("is the plain Scene when no saved Workspace is held", async () => {
    render(<MemoryRouter><ScratchSceneRoute /></MemoryRouter>);
    expect(screen.getByText("the Scene")).toBeTruthy();
    await waitFor(() => expect(m.open).not.toHaveBeenCalled());
  });

  it("asks before emptying a changed Scene; Cancel keeps it, OK empties it", async () => {
    useSceneSessionStore.setState({ savedWorkspace: { id: "w1", name: "Bridges" }, dirty: true });
    m.ask.mockResolvedValue(false);
    const view = render(<MemoryRouter><ScratchSceneRoute /></MemoryRouter>);
    await waitFor(() => expect(m.ask).toHaveBeenCalledTimes(1));
    expect(m.open).not.toHaveBeenCalled();
    expect(useSceneSessionStore.getState().savedWorkspace).toEqual({ id: "w1", name: "Bridges" });
    view.unmount();
    m.ask.mockResolvedValue(true);
    render(<MemoryRouter><ScratchSceneRoute /></MemoryRouter>);
    expect(await screen.findByText("the Scene")).toBeTruthy();
    expect(m.open).toHaveBeenCalledTimes(1);
    expect(useSceneSessionStore.getState().dirty).toBe(false);
  });

  it("does not ask when the Scene is saved", async () => {
    useSceneSessionStore.setState({ savedWorkspace: { id: "w1", name: "Bridges" }, dirty: false });
    render(<MemoryRouter><ScratchSceneRoute /></MemoryRouter>);
    expect(await screen.findByText("the Scene")).toBeTruthy();
    expect(m.ask).not.toHaveBeenCalled();
  });

  it("still shows the Scene if emptying fails", async () => {
    m.open.mockRejectedValue(new Error("boom"));
    useSceneSessionStore.setState({ savedWorkspace: { id: "w1", name: "Bridges" } });
    render(<MemoryRouter><ScratchSceneRoute /></MemoryRouter>);
    expect(await screen.findByText("the Scene")).toBeTruthy();
  });
});
