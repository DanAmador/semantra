// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AppShell } from "./AppShell";

import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { useSceneOpenBehind, useScenePath } from "@/features/shell/workbench/sceneBehind";

vi.mock("@/features/scene/PersistentSceneShell", () => ({
  PersistentSceneShell: () => <div data-testid="scene-shell" />,
}));
vi.mock("@/shared/ui/primitives/sonner", () => ({ Toaster: () => null }));

/** A page that says whether the layout reports a Scene alive behind it, and where a way back goes. */
const Page = () => (
  <>
    <div data-testid="page">{useSceneOpenBehind() ? "scene behind" : "no scene"}</div>
    <div data-testid="scene-path">{useScenePath()}</div>
  </>
);

/** Follows a link to another route, as a person does. */
const go = (to: string) => fireEvent.click(screen.getByRole("link", { name: `go ${to}` }));

/** A file drag as the browser delivers it: `types` includes "Files". */
const fileDragEvent = (type: string) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", {
    value: { types: ["Files"], files: [new File(["{}"], "graph.json")], dropEffect: "copy" },
  });
  return event;
};

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="*" element={<Page />} />
        </Route>
      </Routes>
      {["/scene", "/settings", "/settings?kind=Part"].map((to) => (
        <Link key={to} to={to}>{`go ${to}`}</Link>
      ))}
    </MemoryRouter>,
  );

const initialSession = useSceneSessionStore.getState();

afterEach(() => {
  cleanup();
  useSceneSessionStore.setState(initialSession, true);
});

// Scene routes went full-bleed in #83; the app sidebar retired everywhere with /sources and the
// dashboard (#177), so the top-left card and the Datasets drawer are the way to Datasets.
describe("AppShell", () => {
  it.each(["/scene", "/shared/abc123", "/anything-else"])("renders its page with no app sidebar on %s", (path) => {
    renderAt(path);
    expect(screen.getByTestId("page")).toBeTruthy();
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(screen.queryByLabelText(/sidebar/i)).toBeNull();
  });

  // #178: Settings opens over a live Scene. The hidden layer must be out of reach (no Tab stop in an
  // invisible toolbar), and the page learns the Scene is there from the outlet.
  it("keeps a Scene open behind a page out of reach, and tells the page it is there", () => {
    useSceneSessionStore.setState({ sceneOpen: true, sceneVisible: false });
    renderAt("/settings");
    const scene = screen.getByTestId("scene-shell").closest("main")!;
    expect(scene.hasAttribute("inert")).toBe(true);
    expect(scene.getAttribute("aria-hidden")).toBe("true");
    const page = screen.getByTestId("page");
    expect(page.closest("[inert]")).toBeNull();
    expect(page.textContent).toBe("scene behind");
  });

  it("takes the page layer out of reach while the Scene shows, and the Scene is the main landmark", () => {
    useSceneSessionStore.setState({ sceneOpen: true, sceneVisible: true });
    renderAt("/scene");
    expect(screen.getByTestId("page").closest("[inert]")).not.toBeNull();
    expect(screen.getByRole("main").contains(screen.getByTestId("scene-shell"))).toBe(true);
    expect(screen.getByRole("main").hasAttribute("inert")).toBe(false);
  });

  // #204: the Scene's own drop target is off while it is parked, so a file let go on a page (Settings
  // has no drop zone at all) would open in the browser and take the unsaved Workspace with it.
  it("keeps a file dropped on a page out of the browser while the Scene is parked behind it", () => {
    useSceneSessionStore.setState({ sceneOpen: true, sceneVisible: false });
    renderAt("/settings");
    for (const type of ["dragover", "drop"]) {
      const event = fileDragEvent(type);
      screen.getByTestId("page").dispatchEvent(event);
      expect(event.defaultPrevented, type).toBe(true);
    }
  });

  it("leaves file drags to the Scene's own drop target while the Scene shows, and to the browser with no Scene", () => {
    useSceneSessionStore.setState({ sceneOpen: true, sceneVisible: true });
    renderAt("/scene");
    const onScene = fileDragEvent("drop");
    screen.getByTestId("scene-shell").dispatchEvent(onScene);
    expect(onScene.defaultPrevented).toBe(false);
    cleanup();

    // No Scene, so no Workspace to lose.
    useSceneSessionStore.setState({ sceneOpen: false, sceneVisible: false });
    renderAt("/settings");
    const onPage = fileDragEvent("drop");
    screen.getByTestId("page").dispatchEvent(onPage);
    expect(onPage.defaultPrevented).toBe(false);
  });

  // #204: a way back from a page returns to the Scene route last shown, so Back from a share goes
  // to the share and not to a fresh /scene.
  it("tells a page the address the Scene behind it was last shown on", () => {
    useSceneSessionStore.setState({ sceneOpen: true, sceneVisible: true });
    renderAt("/shared/abc123");
    expect(screen.getByTestId("scene-path").textContent).toBe("/shared/abc123");
    go("/settings");
    expect(screen.getByTestId("scene-path").textContent).toBe("/shared/abc123");
    // The Scene moved on to its own route, and the page follows.
    go("/scene");
    act(() => useSceneSessionStore.getState().showScene());
    go("/settings");
    expect(screen.getByTestId("scene-path").textContent).toBe("/scene");
  });

  it("sends a way back to /scene once the Scene that was behind the page is closed", () => {
    useSceneSessionStore.setState({ sceneOpen: true, sceneVisible: true });
    renderAt("/shared/abc123");
    go("/settings");
    act(() => useSceneSessionStore.setState({ sceneOpen: false, sceneVisible: false }));
    expect(screen.getByTestId("scene-path").textContent).toBe("/scene");
  });

  // #205: every page scrolls in one layer, so a page opened after a long one starts at its top.
  it("starts another page at its top, and keeps the place when only the query changes", () => {
    useSceneSessionStore.setState({ sceneOpen: true, sceneVisible: false });
    const { container } = renderAt("/workspace");
    const layer = container.querySelector<HTMLElement>("[data-page-layer]")!;
    layer.scrollTop = 800;
    go("/settings");
    expect(layer.scrollTop).toBe(0);
    layer.scrollTop = 300;
    fireEvent.click(screen.getByRole("link", { name: "go /settings?kind=Part" }));
    expect(layer.scrollTop).toBe(300);
  });
});
