// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: false }));

const api = vi.hoisted(() => ({
  list: vi.fn(),
  rename: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("./savedWorkspaceApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./savedWorkspaceApi")>()),
  listSavedWorkspaces: api.list,
  renameSavedWorkspace: api.rename,
  deleteSavedWorkspace: api.remove,
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), loading: vi.fn(), dismiss: vi.fn() } }));

import { WorkspacesPage } from "./WorkspacesPage";

const ROWS = [
  { id: "w1", name: "Bridges", updatedAt: "2026-10-06T10:00:00Z" },
  { id: "w2", name: "Engines", updatedAt: "2026-10-05T10:00:00Z" },
];

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={["/workspaces"]}>
      <WorkspacesPage />
    </MemoryRouter>,
  );

beforeEach(() => {
  api.list.mockReset().mockResolvedValue(ROWS);
  api.rename.mockReset().mockResolvedValue(undefined);
  api.remove.mockReset().mockResolvedValue(undefined);
});
afterEach(cleanup);

describe("WorkspacesPage", () => {
  it("lists the saved Workspaces, each with an Open link to its address", async () => {
    renderPage();
    expect(await screen.findByText("Bridges")).toBeTruthy();
    expect(screen.getByText("Engines")).toBeTruthy();
    const open = screen.getAllByRole("link", { name: "Open" });
    expect(open.map((a) => a.getAttribute("href"))).toEqual(["/w/w1", "/w/w2"]);
  });

  it("says so when nothing is saved", async () => {
    api.list.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText(/Nothing saved yet/)).toBeTruthy();
    const buttons = screen.getAllByRole("link", { name: "New Workspace" });
    expect(buttons.length).toBe(2); // the header's action and the empty state's own
    expect(buttons.every((a) => a.getAttribute("href") === "/scene")).toBe(true);
  });

  it("shows a skeleton while loading", () => {
    api.list.mockReturnValue(new Promise(() => undefined));
    renderPage();
    expect(screen.getByRole("status", { name: "Loading Workspaces" })).toBeTruthy();
  });

  it("offers Retry when the list fails, and lists after it", async () => {
    api.list.mockRejectedValueOnce(new Error("boom"));
    renderPage();
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Bridges")).toBeTruthy();
    expect(api.list).toHaveBeenCalledTimes(2);
  });

  it("deletes once on a double click, with the dialog disabled meanwhile", async () => {
    let finish: () => void = () => undefined;
    api.remove.mockReturnValue(new Promise<void>((r) => (finish = r)));
    renderPage();
    await screen.findByText("Bridges");
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[0]!);
    const del = await screen.findByRole("button", { name: "Delete" });
    fireEvent.click(del);
    fireEvent.click(del);
    expect(api.remove).toHaveBeenCalledTimes(1);
    expect((screen.getByRole("button", { name: "Keep it" }) as HTMLButtonElement).disabled).toBe(true);
    api.list.mockResolvedValue([ROWS[1]!]);
    finish();
    await waitFor(() => expect(screen.queryByText("Bridges")).toBeNull());
  });

  it("renames a Workspace, then lists again", async () => {
    renderPage();
    await screen.findByText("Bridges");
    fireEvent.click(screen.getAllByRole("button", { name: "Rename" })[0]!);
    const input = await screen.findByLabelText("Name");
    fireEvent.change(input, { target: { value: "Viaducts" } });
    api.list.mockResolvedValue([{ ...ROWS[0]!, name: "Viaducts" }, ROWS[1]!]);
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(api.rename).toHaveBeenCalledWith("w1", "Viaducts"));
    expect(await screen.findByText("Viaducts")).toBeTruthy();
    expect(api.list).toHaveBeenCalledTimes(2);
  });

  it("renaming the open Workspace sets its name in the Scene session at once", async () => {
    const { useSceneSessionStore } = await import("@/features/scene/state/sceneSessionStore");
    useSceneSessionStore.getState().setSavedWorkspace({ id: "w1", name: "Bridges" });
    renderPage();
    await screen.findByText("Bridges");
    fireEvent.click(screen.getAllByRole("button", { name: "Rename" })[0]!);
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: " Viaducts " } });
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(useSceneSessionStore.getState().savedWorkspace).toEqual({ id: "w1", name: "Viaducts" }));
    useSceneSessionStore.getState().setSavedWorkspace(null);
  });

  it("deletes a Workspace after the confirmation, then lists again", async () => {
    renderPage();
    await screen.findByText("Bridges");
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[1]!);
    expect(await screen.findByText('Delete "Engines"?')).toBeTruthy();
    api.list.mockResolvedValue([ROWS[0]!]);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith("w2"));
    await waitFor(() => expect(screen.queryByText("Engines")).toBeNull());
  });

  it("keeps the Workspace when the confirmation is declined", async () => {
    renderPage();
    await screen.findByText("Bridges");
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" })[0]!);
    fireEvent.click(await screen.findByRole("button", { name: "Keep it" }));
    expect(api.remove).not.toHaveBeenCalled();
    expect(screen.getByText("Bridges")).toBeTruthy();
  });

  it("wraps the header and title row so New Workspace stays on screen at phone width", async () => {
    renderPage();
    await screen.findByText("Bridges");

    const bannerRow = screen.getByRole("banner").firstElementChild as HTMLElement;
    expect(bannerRow.className).toContain("flex-wrap");

    const newWorkspaceLink = screen.getByRole("link", { name: "New Workspace" });
    const titleRow = screen.getByRole("heading", { level: 1, name: "Workspaces" }).closest("div")?.parentElement;
    expect(titleRow?.contains(newWorkspaceLink)).toBe(true);
    expect(titleRow?.className).toContain("flex-wrap");
  });
});
