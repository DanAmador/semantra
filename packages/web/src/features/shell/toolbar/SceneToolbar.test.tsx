// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SceneToolbar } from "./SceneToolbar";

import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { useLensStore } from "@/features/datasets/lens/lensStore";
import { useCheatsheetStore } from "@/features/interaction/state/cheatsheetStore";
import { useQueryHistoryStore } from "@/features/interaction/state/queryHistoryStore";
import { PHONE_QUERY } from "@/shared/hooks/useIsPhone";
import { SceneFitProvider, fitForWidth } from "@/features/shell/zones/sceneFit";
import { anchorSelector } from "@/features/tour/tourAnchors";
import { useThemeStore } from "@/shared/lib/theme/themeStore";

const calls = vi.hoisted(() => ({ fit: 0, undo: 0, redo: 0 }));
// Ticket 071: the toolbar's Undo runs the Cmd-Z shortcut's own `undo`, over the query history.
vi.mock("@/features/interaction/state/queryHistoryStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/interaction/state/queryHistoryStore")>()),
  undo: () => {
    calls.undo += 1;
    return Promise.resolve(true);
  },
  redo: () => {
    calls.redo += 1;
    return Promise.resolve(true);
  },
}));
vi.mock("@/features/interaction/lib/frameSelectionOrFitAll", () => ({
  // The toolbar's Fit runs the F key's own action, not a copy of it.
  frameSelectionOrFitAll: () => {
    calls.fit += 1;
  },
}));
// Dialogs have their own suites; here only whether the toolbar opens them.
vi.mock("@/features/scene/sharing/ShareDialog", () => ({
  ShareDialog: () => <div role="dialog" aria-label="Share this scene" />,
}));
vi.mock("@/features/scene/saved/SaveWorkspaceDialog", () => ({
  SaveWorkspaceDialog: () => <div role="dialog" aria-label="Save this Workspace" />,
}));

// The account slot reads the session (#218); its own suite covers it signed in. The slot shows
// only outside the static demo, so this suite says which build it is, as the static suite does.
vi.mock("@/shared/auth/AuthProvider", () => ({ useAuth: () => ({ session: null, loading: false }) }));
vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: false }));

const renderToolbar = () =>
  render(
    <MemoryRouter>
      <SceneToolbar />
    </MemoryRouter>,
  );

const renderToolbarAt = (rem: number) =>
  render(
    <MemoryRouter>
      <SceneFitProvider value={fitForWidth(rem)}>
        <SceneToolbar />
      </SceneFitProvider>
    </MemoryRouter>,
  );

const openMore = () => {
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  return screen.getByRole("dialog", { name: "More actions" });
};
const menuGone = () => screen.queryByRole("dialog", { name: "More actions" }) === null;

describe("SceneToolbar (#83)", () => {
  beforeEach(() => {
    calls.fit = 0;
    calls.undo = 0;
    calls.redo = 0;
    useQueryHistoryStore.setState({ past: [], future: [], busy: false });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    useCheatsheetStore.setState({ isOpen: false });
    useThemeStore.getState().setPreference("system");
    useCommandPaletteStore.getState().close();
  });

  // Ticket quiet-scene/132: the bar is the controls used every minute, in this order.
  it("lays out the command palette, Group, Order by, Blueprint, View, Share and More actions in order, and nothing else", () => {
    renderToolbar();
    const toolbar = screen.getByRole("toolbar", { name: "Scene tools" });
    const names = [...toolbar.querySelectorAll("button, a[href]")].map(
      (control) => control.getAttribute("aria-label") ?? control.textContent?.trim(),
    );
    expect(names).toEqual([
      "Command palette",
      "Group on or off",
      "Grouping options",
      "Order by",
      "Blueprint",
      "View",
      "Share",
      "More actions",
    ]);
    // Find paths and Queries are not on the bar (R7, R8), nor are the moved controls.
    for (const gone of ["Find paths", "Queries", "Undo", "Save", "Capture block", "Labels", "Keyboard shortcuts"]) {
      expect(names).not.toContain(gone);
    }
    expect(within(toolbar).queryByRole("radiogroup")).toBeNull();
  });

  // Ticket 073: the query bar is gone, so the toolbar opens the palette for a mouse, a finger and the
  // tour. It is the bar's first control, and it opens the centred pop-up that Cmd-K and `/` open.
  it("opens the command palette from its first button, which names its keys and carries the tour's anchor", () => {
    renderToolbar();
    const toolbar = screen.getByRole("toolbar", { name: "Scene tools" });
    const button = within(toolbar).getByRole("button", { name: "Command palette" });
    expect(toolbar.querySelector("button, a[href]")).toBe(button);
    expect(button.getAttribute("title")).toContain("⌘K");
    expect(button.getAttribute("title")).toContain("/");
    expect(button.getAttribute("aria-keyshortcuts")).toBe("Meta+K Control+K /");
    expect(button.getAttribute("aria-haspopup")).toBe("dialog");
    expect(document.querySelector(anchorSelector("command-palette"))).toBe(button);

    fireEvent.click(button);
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
    // A second press while it is open leaves it open: the button opens, Cmd-K toggles.
    fireEvent.click(button);
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
  });

  it("opens the share dialog, and has no Find paths button (R7)", () => {
    renderToolbar();
    expect(screen.queryByRole("button", { name: "Find paths" })).toBeNull();
    const share = screen.getByRole("button", { name: "Share" });
    expect(document.querySelector(anchorSelector("share"))).toBe(share);
    fireEvent.click(share);
    expect(screen.getByRole("dialog", { name: "Share this scene" })).toBeTruthy();
  });

  it("moves focus along the bar with the arrow keys, Home and End", () => {
    // jsdom lays nothing out; treat every control as shown.
    const rects = vi
      .spyOn(HTMLElement.prototype, "getClientRects")
      .mockReturnValue([{}] as unknown as DOMRectList);
    renderToolbar();
    const toolbar = screen.getByRole("toolbar", { name: "Scene tools" });
    const share = screen.getByRole("button", { name: "Share" });
    share.focus();

    fireEvent.keyDown(share, { key: "ArrowRight" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "More actions" }));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(share);

    fireEvent.keyDown(share, { key: "End" });
    const stops = [...toolbar.querySelectorAll<HTMLElement>("button, a[href]")];
    expect(document.activeElement).toBe(stops.at(-1));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(stops[0]);
    rects.mockRestore();
  });

  // The theme left the toolbar for the Settings page (#178, #160 ruling 12), on the bar and in the
  // overflow alike; the View menu's last row leads there at every width.
  it("has no theme switch, and the View menu leads to Settings instead", () => {
    useThemeStore.getState().setPreference("light");
    // The menu's Wander pace slider (Radix, #150) measures itself; jsdom has no ResizeObserver.
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    renderToolbar();
    const toolbar = screen.getByRole("toolbar", { name: "Scene tools" });
    expect(within(toolbar).queryByRole("button", { name: /dark mode|light mode|theme/i })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "View" }));
    const menu = screen.getByRole("dialog", { name: "View options" });
    expect(within(menu).queryByRole("region", { name: "Actions" })).toBeNull();
    expect(within(menu).getByRole("link", { name: "Settings" }).getAttribute("href")).toBe("/settings");
  });

  // R4: the rows of the More actions menu. Undo (ticket 071) and Fit left the bar for them; Cmd-Z, Shift-Cmd-Z
  // and F stay their shortcuts.
  describe("the More actions rows", () => {
    it("has the same title on the button and the menu, and no Add data", () => {
      renderToolbar();
      expect(screen.getByRole("button", { name: "More actions" }).getAttribute("title")).toBe("More actions");
      expect(within(openMore()).queryByRole("button", { name: "Add data" })).toBeNull();
    });

    it("runs Fit, naming the F key, and closes the menu so the framed graph is seen", () => {
      renderToolbar();
      const row = within(openMore()).getByRole("button", { name: "Frame selection or fit graph" });
      expect(row.getAttribute("title")).toContain("(F)");
      fireEvent.click(row);
      expect(calls.fit).toBe(1);
      expect(menuGone()).toBe(true);
    });

    it("has Undo, standing down with nothing to undo, runs the Cmd-Z undo and leaves the menu open", () => {
      renderToolbar();
      const undo = within(openMore()).getByRole("button", { name: "Undo" }) as HTMLButtonElement;
      expect(undo.disabled).toBe(true);
      expect(undo.title).toContain("⌘Z");

      act(() => useQueryHistoryStore.setState({ past: [{ changes: [] } as never], busy: false }));
      expect(undo.disabled).toBe(false);
      fireEvent.click(undo);
      expect(calls.undo).toBe(1);
      expect(menuGone()).toBe(false);

      // An undo still restoring results takes no second press.
      act(() => useQueryHistoryStore.setState({ busy: true }));
      expect(undo.disabled).toBe(true);
    });

    it("has Redo, standing down with nothing undone, and runs the Shift-Cmd-Z redo", () => {
      renderToolbar();
      const redo = within(openMore()).getByRole("button", { name: "Redo" }) as HTMLButtonElement;
      expect(redo.disabled).toBe(true);
      act(() => useQueryHistoryStore.setState({ future: [{ changes: [] } as never], busy: false }));
      expect(redo.disabled).toBe(false);
      fireEvent.click(redo);
      expect(calls.redo).toBe(1);
      expect(menuGone()).toBe(false);
    });

    it("opens the keyboard cheatsheet from its Keyboard shortcuts row (?)", () => {
      renderToolbar();
      fireEvent.click(within(openMore()).getByRole("button", { name: "Keyboard shortcuts" }));
      expect(useCheatsheetStore.getState().isOpen).toBe(true);
    });

    // #218: the account slot is the menu's last row. Signed out it is one Sign in link to /login.
    it("ends with Sign in, a link to /login, when nobody is signed in", () => {
      renderToolbar();
      const menu = openMore();
      const rows = [...menu.querySelectorAll<HTMLElement>("button, a[href]")];
      const signIn = within(menu).getByRole("link", { name: "Sign in" });
      expect(rows.at(-1)).toBe(signIn);
      expect(signIn.getAttribute("href")).toBe("/login");
    });
  });

  // A phone has no Cmd-Z: Undo stays on its bar, and its row leaves the menu.
  it("keeps Undo on a phone's bar, running the same undo, with nothing to undo it stands down", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === PHONE_QUERY,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    renderToolbarAt(28.5);
    const undo = within(screen.getByRole("toolbar", { name: "Scene tools" })).getByRole("button", { name: "Undo" });
    expect(undo.hasAttribute("disabled")).toBe(true);
    expect(undo.getAttribute("aria-keyshortcuts")).toBe("Meta+Z Control+Z");
    act(() => useQueryHistoryStore.setState({ past: [{ changes: [] } as never], busy: false }));
    fireEvent.click(undo);
    expect(calls.undo).toBe(1);
    expect(within(openMore()).queryByRole("button", { name: "Undo" })).toBeNull();
  });

  describe("a Thin Scene", () => {
    const THIN_REM = 188 / 16;

    it("opens the share dialog from its row", () => {
      renderToolbarAt(THIN_REM);
      fireEvent.click(within(openMore()).getByRole("button", { name: "Share" }));
      expect(screen.getByRole("dialog", { name: "Share this scene" })).toBeTruthy();
    });

    // Ticket 073: under 20 rem the palette's button is the overflow's first row; the ⋯ carries its anchor.
    it("opens the command palette from its first row and closes the menu", () => {
      renderToolbarAt(THIN_REM);
      const more = screen.getByRole("button", { name: "More actions" });
      expect(more.getAttribute("data-tour-folded")?.split(" ")).toContain("command-palette");
      const menu = openMore();
      const row = within(menu).getByRole("button", { name: "Command palette" });
      expect(menu.querySelector("button")).toBe(row);
      fireEvent.click(row);
      expect(useCommandPaletteStore.getState().isOpen).toBe(true);
      expect(menuGone()).toBe(true);
    });
  });
});

describe("SceneToolbar Blueprint button (ticket quiet-scene/163)", () => {
  afterEach(() => {
    cleanup();
    useLensStore.setState({ open: false, focus: null, pins: {} });
  });
  it("looks pressed while the Blueprint is open, toggles it on a click, and is the tour's blueprint anchor", () => {
    useLensStore.setState({ open: false, focus: null, pins: {} });
    renderToolbar();
    const button = screen.getByRole("button", { name: "Blueprint" });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(document.querySelector('[data-tour-anchor="blueprint-toggle"]')).toBe(button);
    fireEvent.click(button);
    expect(useLensStore.getState().open).toBe(true);
    expect(screen.getByRole("button", { name: "Blueprint" }).getAttribute("aria-pressed")).toBe("true");
  });
});
