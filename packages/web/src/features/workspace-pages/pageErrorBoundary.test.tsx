// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

const overview = vi.hoisted(() => ({ broken: true }));
vi.mock("./overview/WorkspaceOverview", () => ({
  WorkspaceOverview: () => {
    if (overview.broken) throw new Error("boom");
    return <div data-testid="live-overview" />;
  },
}));

import { WorkspaceOverviewPage } from "./WorkspaceOverviewPage";

afterEach(cleanup);

describe("a broken overview page (#220)", () => {
  it("shows Retry and Back to the Scene on the page, with the Scene still mounted", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <MemoryRouter initialEntries={["/workspace"]}>
        <div data-testid="scene" />
        <Routes>
          <Route element={<Outlet context={{ sceneOpen: true }} />}>
            <Route path="/workspace" element={<WorkspaceOverviewPage />} />
            <Route path="/scene" element={<p>The Scene</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(screen.getByRole("link", { name: "Back to the Scene" }).getAttribute("href")).toBe("/scene");
    expect(screen.getByTestId("scene")).toBeTruthy();
    overview.broken = false;
    fireEvent.click(retry);
    expect(await screen.findByTestId("live-overview")).toBeTruthy();
    expect(screen.getByTestId("scene")).toBeTruthy();
  });
});
