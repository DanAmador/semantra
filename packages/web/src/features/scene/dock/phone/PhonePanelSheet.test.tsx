// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: false }));

vi.mock("@/features/scene/dock/panelRegistry", async () =>
  (await import("@/features/scene/dock/__fixtures__/testPanelRegistry")).testPanelRegistry([
    ["node-details", "Inspector"],
    ["hierarchy-explorer", "Scene Queries"],
    ["graph-changes", "Graph Changes"],
    ["physics", "Physics"],
    ["seed", "Seed"],
  ], " body"),
);

import { useDockStore } from "../dockStore";
import { openPanel } from "../panelCommands";

import { PhonePanelSheet } from "./PhonePanelSheet";
import { usePhoneSheetStore } from "./phoneSheetStore";

import { PHONE_QUERY } from "@/shared/hooks/useIsPhone";
import { useDevModeStore } from "@/shared/config/devMode";

const sheet = () => usePhoneSheetStore.getState();
const dialog = () => screen.queryByRole("dialog", { name: "Panels" });
const handle = () => {
  const element = document.querySelector<HTMLElement>("[data-sheet-handle]");
  if (!element) throw new Error("no handle");
  return element;
};

/** Drag the handle from y 400 down by `dy`, `elapsed` ms from press to release. */
const drag = (dy: number, elapsed: number) => {
  const now = vi.spyOn(performance, "now");
  now.mockReturnValue(1000);
  fireEvent.pointerDown(handle(), { clientY: 400, pointerId: 1 });
  now.mockReturnValue(1000 + elapsed / 2);
  fireEvent.pointerMove(handle(), { clientY: 400 + dy / 2, pointerId: 1 });
  now.mockReturnValue(1000 + elapsed);
  fireEvent.pointerMove(handle(), { clientY: 400 + dy, pointerId: 1 });
  fireEvent.pointerUp(handle(), { clientY: 400 + dy, pointerId: 1 });
  now.mockRestore();
};

describe("PhonePanelSheet (spec §10)", () => {
  beforeAll(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });
  beforeEach(() => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === PHONE_QUERY,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    useDevModeStore.setState({ devMode: false });
    useDockStore.setState({ api: null, panels: [], openPanelIds: [], visiblePanelIds: [], pending: [] });
    usePhoneSheetStore.setState({ mounted: false, shown: false, tabs: [], active: null });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    usePhoneSheetStore.setState({ mounted: false, shown: false, tabs: [], active: null });
    useDockStore.setState({ api: null, panels: [], openPanelIds: [], visiblePanelIds: [], pending: [] });
  });

  it("routes the seam while mounted, and stays out of sight until a Panel opens", () => {
    const { unmount } = render(<PhonePanelSheet />);
    expect(sheet().mounted).toBe(true);
    expect(dialog()).toBeNull();
    unmount();
    expect(sheet().mounted).toBe(false);
  });

  it("opens, on mounting, the Panels asked for before it was there", () => {
    openPanel("physics");
    expect(useDockStore.getState().pending).toEqual(["physics"]);
    render(<PhonePanelSheet />);
    expect(useDockStore.getState().pending).toEqual([]);
    expect(sheet()).toMatchObject({ tabs: ["physics"], active: "physics", shown: true });
  });

  it("is a non-modal dialog named Panels, with a tab per open Panel and the active Panel's body", () => {
    render(<PhonePanelSheet />);
    act(() => {
      openPanel("node-details");
      openPanel("physics");
    });
    const region = dialog();
    expect(region).not.toBeNull();
    expect(region?.getAttribute("aria-modal")).toBe("false");
    // It covers the Scene, so the camera frames above it.
    expect(region?.hasAttribute("data-scene-obstruction")).toBe(true);
    const tabs = within(region!).getAllByRole("tab");
    expect(tabs.map((tab) => tab.getAttribute("aria-label"))).toEqual(["Inspector", "Physics"]);
    expect(tabs.map((tab) => tab.textContent)).toEqual(["", "Physics"]);
    expect(document.querySelector('[data-semantra-panel="physics"]')).not.toBeNull();
    expect(document.querySelector('[data-semantra-panel="node-details"]')).toBeNull();

    // Radix Tabs pick on mouseDown.
    fireEvent.mouseDown(within(region!).getByRole("tab", { name: "Inspector" }));
    expect(sheet().active).toBe("node-details");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Inspector", ""]);
    expect(document.querySelector('[data-semantra-panel="node-details"]')).not.toBeNull();
    expect(screen.getByText("Inspector body")).toBeTruthy();
  });

  it("with five Panels open, names only the active pill, keeps every tab named, and opens the Panels list from plus", () => {
    render(<PhonePanelSheet />);
    act(() => {
      openPanel("datasets");
      openPanel("connector-library");
      openPanel("physics");
      openPanel("hierarchy-explorer");
      openPanel("node-details");
    });

    const region = dialog()!;
    const tabs = within(region).getAllByRole("tab");
    expect(tabs).toHaveLength(5);

    const expectedNames = ["Datasets", "Connector library", "Physics", "Scene Queries", "Inspector"];
    for (const name of expectedNames) {
      const tab = within(region).getByRole("tab", { name });
      expect(tab.className).toContain("min-h-[44px]");
    }
    expect(tabs.map((tab) => tab.textContent)).toEqual(["", "", "", "", "Inspector"]);

    // Switching to Scene Queries moves the visible short word ("Queries") to it and leaves the rest icon-only.
    fireEvent.mouseDown(within(region).getByRole("tab", { name: "Scene Queries" }));
    expect(tabs.map((tab) => tab.textContent)).toEqual(["", "", "", "Queries", ""]);

    // Plus button is an icon-only 44 px target that opens the Panels list.
    const plus = within(region).getByRole("button", { name: "Panels" });
    expect(plus.textContent).toBe("");
    expect(plus.className).toContain("min-h-[44px]");
    expect(plus.className).toContain("min-w-[44px]");
    expect(within(region).getByRole("button", { name: "Close" }).className).toContain("min-h-[44px]");

    fireEvent.click(plus);
    expect(screen.getByRole("list", { name: "Panels to open" })).toBeTruthy();
  });

  it("lists the offered Panels under the Panels button, and picking one opens it", () => {
    render(<PhonePanelSheet />);
    act(() => openPanel("node-details"));
    fireEvent.click(within(dialog()!).getByRole("button", { name: "Panels" }));
    const list = screen.getByRole("list", { name: "Panels to open" });
    const names = within(list)
      .getAllByRole("checkbox")
      .map((row) => row.textContent);
    expect(names.some((name) => name?.startsWith("Physics"))).toBe(true);
    expect(names.some((name) => name?.startsWith("Scene Queries"))).toBe(true);
    // Graph Changes and Seed come only with Developer tools (R28); Scene Queries is everyone's (ticket 072).
    for (const hidden of ["Graph Changes", "Seed"]) expect(within(list).queryByRole("checkbox", { name: hidden })).toBeNull();
    expect(within(list).getByRole("checkbox", { name: "Inspector" }).getAttribute("aria-checked")).toBe("true");

    fireEvent.click(within(list).getByRole("checkbox", { name: "Physics" }));
    expect(sheet()).toMatchObject({ tabs: ["node-details", "physics"], active: "physics", shown: true });
    expect(screen.queryByRole("list", { name: "Panels to open" })).toBeNull();
  });

  it("hides on a drag of the handle down 100 px, keeping the tabs", () => {
    render(<PhonePanelSheet />);
    act(() => openPanel("node-details"));
    drag(100, 1000);
    expect(dialog()).toBeNull();
    expect(sheet()).toMatchObject({ shown: false, tabs: ["node-details"] });
  });

  it("stays up on a short slow drag, and hides on a short fast flick", () => {
    render(<PhonePanelSheet />);
    act(() => openPanel("node-details"));
    drag(40, 1000);
    expect(dialog()).not.toBeNull();
    expect(dialog()!.style.transform).toBe("");
    drag(40, 20);
    expect(dialog()).toBeNull();
  });

  it("an upward drag never hides it", () => {
    render(<PhonePanelSheet />);
    act(() => openPanel("node-details"));
    drag(-200, 20);
    expect(dialog()).not.toBeNull();
  });

  it("hides on Escape pressed inside it", () => {
    render(<PhonePanelSheet />);
    act(() => openPanel("node-details"));
    fireEvent.keyDown(within(dialog()!).getByRole("tab", { name: "Inspector" }), { key: "Escape" });
    expect(dialog()).toBeNull();
    expect(sheet().tabs).toEqual(["node-details"]);
  });

  it("hides on Close, and the next open shows it again on that Panel", () => {
    render(<PhonePanelSheet />);
    act(() => openPanel("node-details"));
    fireEvent.click(within(dialog()!).getByRole("button", { name: "Close" }));
    expect(dialog()).toBeNull();
    act(() => openPanel("physics"));
    expect(dialog()).not.toBeNull();
    expect(within(dialog()!).getAllByRole("tab")).toHaveLength(2);
    expect(document.querySelector('[data-semantra-panel="physics"]')).not.toBeNull();
  });

  it("takes pointer events on itself only", () => {
    render(<PhonePanelSheet />);
    act(() => openPanel("node-details"));
    expect(dialog()!.className).toContain("pointer-events-auto");
    expect(dialog()!.className).toContain("h-[60dvh]");
    expect(handle().style.touchAction).toBe("none");
  });
});
