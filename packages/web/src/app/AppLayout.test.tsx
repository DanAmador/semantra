// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Suspense } from "react";
import { Link, MemoryRouter, Outlet, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AppLayout } from "./AppLayout";

import { useSceneOpenBehind } from "@/features/shell/workbench/sceneBehind";

const auth = vi.hoisted(() => ({ session: null, loading: false, headersPending: false }));
vi.mock("@/shared/auth/AuthProvider", () => ({ useAuth: () => auth }));
// The Scene's layer pulls in three.js; a marked outlet stands in for it.
vi.mock("./AppShell", () => ({
  AppShell: () => (
    <div data-testid="scene-layer">
      <Outlet context={{ sceneOpen: true }} />
    </div>
  ),
}));
vi.mock("@/shared/ui/primitives/sonner", () => ({ Toaster: () => null }));
// The Scene's boot work (connectors, saved mappings, the browser Workspace) is not this suite's.
vi.mock("./sceneBoot", () => ({ bootScene: () => Promise.resolve() }));

/** A page that says whether the layout reports a Scene behind it. */
const Page = ({ name }: { name: string }) => {
  const sceneOpen = useSceneOpenBehind();
  return (
    <div>
      <p>{`${name}, scene behind: ${sceneOpen ? "yes" : "no"}`}</p>
      <Link to="/scene">To the Scene</Link>
      <Link to="/settings">To Settings</Link>
    </div>
  );
};

const tree = (path: string) => (
  <MemoryRouter initialEntries={[path]}>
    <Suspense fallback={<p>Loading route</p>}>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/scene" element={<Page name="Scene" />} />
          <Route path="/settings" element={<Page name="Settings" />} />
        </Route>
      </Routes>
    </Suspense>
  </MemoryRouter>
);

const renderAt = (path: string) => render(tree(path));

afterEach(() => {
  cleanup();
  auth.loading = false;
  auth.headersPending = false;
});

describe("AppLayout (#178)", () => {
  it("renders a page opened on its own without the Scene's layer, and says no Scene is behind it", () => {
    renderAt("/settings");
    expect(screen.getByText("Settings, scene behind: no")).toBeTruthy();
    expect(screen.queryByTestId("scene-layer")).toBeNull();
  });

  it("renders a Scene route in the Scene's layer, with no session", async () => {
    renderAt("/scene");
    expect(await screen.findByTestId("scene-layer")).toBeTruthy();
    expect(screen.getByText("Scene, scene behind: yes")).toBeTruthy();
  });

  it("keeps the Scene's layer for every page once a Scene route has opened", async () => {
    renderAt("/settings");
    fireEvent.click(screen.getByRole("link", { name: "To the Scene" }));
    expect(await screen.findByTestId("scene-layer")).toBeTruthy();

    fireEvent.click(screen.getByRole("link", { name: "To Settings" }));
    expect(screen.getByTestId("scene-layer")).toBeTruthy();
    expect(screen.getByText("Settings, scene behind: yes")).toBeTruthy();
  });

  it("waits for the request headers before it renders a route", async () => {
    auth.headersPending = true;
    const { rerender } = renderAt("/scene");
    expect(screen.getByText("Loading…")).toBeTruthy();
    expect(screen.queryByTestId("scene-layer")).toBeNull();

    auth.headersPending = false;
    await act(async () => rerender(tree("/scene")));
    expect(await screen.findByTestId("scene-layer")).toBeTruthy();
  });

  // #218 review, finding 2: an Account's session changes nothing the app asks the server for, so
  // the app does not wait for Supabase to say who is signed in; the account slot does.
  it("does not wait while who is signed in is still unknown", async () => {
    auth.loading = true;
    renderAt("/scene");
    expect(screen.queryByText("Loading…")).toBeNull();
    expect(await screen.findByTestId("scene-layer")).toBeTruthy();
  });
});
