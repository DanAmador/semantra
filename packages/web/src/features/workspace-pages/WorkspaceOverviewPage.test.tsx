// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

// The part that reads the Scene's stores: a marked stand-in, and a count of how often it was asked for.
const overview = vi.hoisted(() => ({ loads: 0 }));
vi.mock("./overview/WorkspaceOverview", () => {
  overview.loads += 1;
  return { WorkspaceOverview: () => <div data-testid="live-overview" /> };
});

import { WorkspaceOverviewPage } from "./WorkspaceOverviewPage";

/** The page at /workspace, under a layout that says whether a Scene is open behind it. */
const renderPage = ({ sceneOpen }: { sceneOpen?: boolean } = {}) =>
  render(
    <MemoryRouter initialEntries={["/workspace"]}>
      <Routes>
        <Route element={sceneOpen === undefined ? <Outlet /> : <Outlet context={{ sceneOpen }} />}>
          <Route path="/workspace" element={<WorkspaceOverviewPage />} />
          <Route path="/scene" element={<p>The Scene</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

afterEach(cleanup);

describe("WorkspaceOverviewPage (#204)", () => {
  it('says "Nothing is open" when no Scene is alive, and asks for none of the part that reads one', () => {
    renderPage({ sceneOpen: false });
    expect(screen.getByRole("heading", { level: 1, name: "Workspace" })).toBeTruthy();
    expect(screen.queryByText(/Everything in the Scene/)).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "Nothing is open" })).toBeTruthy();
    expect(
      screen.getByText(
        "Nothing is open in this tab yet. Open the Scene and add data. Each Dataset shows up here as soon as it is read.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Back to the Scene" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Save Workspace/ })).toBeNull();
    expect(screen.queryByTestId("live-overview")).toBeNull();
    expect(overview.loads).toBe(0);
  });

  it("is the same empty state outside the app's layout", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 2, name: "Nothing is open" })).toBeTruthy();
  });

  it("offers the way to the Scene from the empty state", () => {
    renderPage({ sceneOpen: false });
    const open = screen.getByRole("link", { name: "Open the Scene" });
    expect(open.getAttribute("href")).toBe("/scene");
    fireEvent.click(open);
    expect(screen.getByText("The Scene")).toBeTruthy();
  });

  it("shows the live overview while a Scene is open behind the page", async () => {
    renderPage({ sceneOpen: true });
    expect(await screen.findByTestId("live-overview")).toBeTruthy();
    expect(screen.queryByText("Nothing is open")).toBeNull();
    expect(overview.loads).toBe(1);
  });
});
