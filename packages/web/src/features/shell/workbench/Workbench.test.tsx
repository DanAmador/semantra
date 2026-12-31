// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";

import { Workbench } from "./Workbench";

import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";

const page = (
  <Workbench title="Settings" description="How Semantra looks in this browser." action={<button type="button">Save</button>}>
    <p>Content</p>
  </Workbench>
);

/** The page at /settings, under a layout that says whether a Scene is open behind it, and where. */
const renderPage = ({ sceneOpen, scenePath }: { sceneOpen?: boolean; scenePath?: string } = {}, content = page) =>
  render(
    <MemoryRouter initialEntries={["/settings"]}>
      <Routes>
        <Route element={sceneOpen === undefined ? <Outlet /> : <Outlet context={{ sceneOpen, scenePath }} />}>
          <Route path="/settings" element={content} />
          <Route path="*" element={<a href="/workspace" data-came-from="">Where the page was opened</a>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

afterEach(cleanup);

describe("Workbench (#178, design.md Layouts)", () => {
  it("lays out a header, the title row, the content and a footer as landmarks", () => {
    renderPage();
    const header = screen.getByRole("banner");
    expect(within(header).getByRole("link", { name: "Semantra" }).getAttribute("href")).toBe("/scene");

    const main = screen.getByRole("main");
    expect(within(main).getByRole("heading", { level: 1, name: "Settings" })).toBeTruthy();
    expect(within(main).getByText("How Semantra looks in this browser.")).toBeTruthy();
    expect(within(main).getByRole("button", { name: "Save" })).toBeTruthy();
    expect(within(main).getByText("Content")).toBeTruthy();

    const footer = screen.getByRole("contentinfo");
    const settings = within(footer).getByRole("link", { name: "Settings" });
    expect(settings.getAttribute("href")).toBe("/settings");
    expect(settings.getAttribute("aria-current")).toBe("page");
  });

  it("links to Overview, Workspaces, Connectors and Settings in the header frame", () => {
    renderPage();
    const header = screen.getByRole("banner");
    const nav = within(header).getByRole("navigation", { name: "Pages" });
    expect(within(nav).getByRole("link", { name: "Overview" }).getAttribute("href")).toBe("/workspace");
    expect(within(nav).getByRole("link", { name: "Workspaces" }).getAttribute("href")).toBe("/workspaces");
    expect(within(nav).getByRole("link", { name: "Connectors" }).getAttribute("href")).toBe("/connectors");
    const settings = within(nav).getByRole("link", { name: "Settings" });
    expect(settings.getAttribute("href")).toBe("/settings");
    expect(settings.getAttribute("aria-current")).toBe("page");
  });

  it("has no Settings link, and so no footer, in a host with settings of its own (obsidian-launch 315)", () => {
    const undo = setHost({ ...browserHost, kind: "obsidian", openSettings: () => undefined });
    try {
      renderPage();
      expect(screen.queryByRole("contentinfo")).toBeNull();
      expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
    } finally {
      undo();
    }
  });

  it("offers Back to the Scene only while a Scene is open behind the page", () => {
    renderPage({ sceneOpen: false });
    expect(screen.queryByRole("link", { name: "Back to the Scene" })).toBeNull();
    cleanup();

    renderPage({ sceneOpen: true });
    expect(screen.getByRole("link", { name: "Back to the Scene" }).getAttribute("href")).toBe("/scene");
  });

  // #204: a page over a shared Scene goes back to that Scene's address, not to a fresh /scene.
  it("sends the brand and Back to the Scene to the address the Scene was last shown on", () => {
    renderPage({ sceneOpen: true, scenePath: "/shared/abc123" });
    expect(screen.getByRole("link", { name: "Back to the Scene" }).getAttribute("href")).toBe("/shared/abc123");
    expect(screen.getByRole("link", { name: "Semantra" }).getAttribute("href")).toBe("/shared/abc123");
  });

  it("puts focus where the page says the person came from after Back to the Scene, and only when it says so", async () => {
    renderPage(
      { sceneOpen: true },
      <Workbench title="Workspace" backFocus="[data-came-from]">
        <p>Content</p>
      </Workbench>,
    );
    fireEvent.click(screen.getByRole("link", { name: "Back to the Scene" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("link", { name: "Where the page was opened" })));
    cleanup();

    // A page that names nothing (Settings) leaves focus where the browser puts it.
    renderPage({ sceneOpen: true });
    fireEvent.click(screen.getByRole("link", { name: "Back to the Scene" }));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(screen.getByText("Where the page was opened")).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
  });

  it("leaves focus alone when Back to the Scene is opened in another tab", async () => {
    renderPage(
      { sceneOpen: true },
      <Workbench title="Workspace" backFocus="h1">
        <p>Content</p>
      </Workbench>,
    );
    fireEvent.click(screen.getByRole("link", { name: "Back to the Scene" }), { metaKey: true });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(document.activeElement).toBe(document.body);
  });

  it("names the browser tab after the page, and gives the old name back when it closes", () => {
    document.title = "Semantra";
    const { unmount } = renderPage();
    expect(document.title).toBe("Settings · Semantra");
    unmount();
    expect(document.title).toBe("Semantra");
  });

  // #205: a Dataset's page says more in its title row than a title and a sentence.
  it("draws a title that is more than its words, a link over it and facts under it, and can take focus on it", () => {
    const titleRef = { current: null as HTMLHeadingElement | null };
    renderPage(
      {},
      <Workbench
        title="Engine"
        heading={
          <span>
            Engine <span>Imported</span>
          </span>
        }
        above={<a href="/workspace">Workspace</a>}
        meta={<ul aria-label="What it can do"><li>Load</li></ul>}
        titleRef={titleRef}
        width="full"
      >
        <p>Content</p>
      </Workbench>,
    );
    const title = screen.getByRole("heading", { level: 1, name: "Engine Imported" });
    expect(titleRef.current).toBe(title);
    // It takes focus from the page, never from the Tab key.
    expect(title.getAttribute("tabindex")).toBe("-1");
    expect(title.previousElementSibling?.textContent).toBe("Workspace");
    expect(within(screen.getByRole("main")).getByRole("list", { name: "What it can do" })).toBeTruthy();
    // The tab is named by the title's words alone.
    expect(document.title).toBe("Engine · Semantra");
  });
});
