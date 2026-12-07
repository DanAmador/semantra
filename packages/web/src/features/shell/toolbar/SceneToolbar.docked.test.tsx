// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/config/staticMode", () => ({ isStaticMode: false }));
const fitCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock("@/features/interaction/lib/frameSelectionOrFitAll", () => ({
  frameSelectionOrFitAll: () => {
    fitCalls.count += 1;
  },
}));
const auth = vi.hoisted(() => ({ session: null as null | { user: { name: string; email: string } } }));
vi.mock("@/shared/auth/AuthProvider", () => ({
  useAuth: () => ({ session: auth.session, loading: false, signOut: async () => {} }),
}));

import { SceneToolbar } from "./SceneToolbar";

import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { useCheatsheetStore } from "@/features/interaction/state/cheatsheetStore";
import { PHONE_QUERY } from "@/shared/hooks/useIsPhone";
import { SceneFitProvider, fitForWidth } from "@/features/shell/zones/sceneFit";

const renderAt = (rem: number) =>
  render(
    <MemoryRouter>
      <SceneFitProvider value={fitForWidth(rem)}>
        <SceneToolbar />
      </SceneFitProvider>
    </MemoryRouter>,
  );

/** A phone: `useIsPhone` reads this media query. */
const asPhone = () =>
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === PHONE_QUERY,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));

const hidden = (element: Element) => element.closest(".hidden") !== null;
const toolbar = () => screen.getByRole("toolbar", { name: "Scene tools" });
const overflowButton = () => within(toolbar()).getByRole("button", { name: "More actions" });
const nameOf = (element: Element) => element.getAttribute("aria-label") ?? element.textContent?.trim() ?? "";

/** The bar's controls in order: buttons and links. */
const barNames = () => [...toolbar().querySelectorAll("button, a[href]")].map(nameOf);

/** The rows of the open More actions menu, in order. */
const rowNames = () => {
  const menu = screen.getByRole("dialog", { name: "More actions" });
  return [...menu.querySelectorAll("button, a[href]")].map(nameOf);
};

/**
 * Ticket quiet-scene/132: the toolbar is the palette's button, Group, Order by, View and Share and a ⋯;
 * the Workspace menu is the strip's (`WorkspaceMenu`). Undo, Redo and Fit are rows of the ⋯ (a phone keeps
 * Undo on the bar); Capture, Labels and 2D/3D are View's rows; the Blueprint is a bar button (163).
 */
describe("SceneToolbar fits the Scene, not the window (spec R3, R4)", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    auth.session = null;
    useCheatsheetStore.setState({ isOpen: false });
  });

  it("in a Thin Scene (17.25 rem) the bar is the one Group button, View and More actions, and the menu holds the rest", () => {
    renderAt(17.25);
    expect(barNames()).toEqual(["Group", "View", "More actions"]);
    expect(screen.queryByRole("button", { name: "Group on or off" })).toBeNull();

    fireEvent.click(overflowButton());
    // The overflow's order: the folded bar items (the palette's button first), then Undo, Redo, Fit, the extras.
    expect(rowNames()).toEqual([
      "Command palette",
      "Share",
      "Order by",
      "Blueprint",
      "Undo",
      "Redo",
      "Frame selection or fit graph",
      "Keyboard shortcuts",
      "Sign in",
    ]);
    // Nothing of it was ever in the View menu, and no Find paths or Queries anywhere.
    for (const gone of ["Find paths", "Queries", "Save", "Capture block", "Labels"]) {
      expect(screen.queryByRole("button", { name: gone })).toBeNull();
    }
  });

  it("at 1440 x 900 (a Scene alone is about 88 rem) the bar is the palette's button, Group, Order by, View and Share, with words", () => {
    renderAt(88);
    expect(barNames()).toEqual([
      "Command palette",
      "Group on or off",
      "Grouping options",
      "Order by",
      "Blueprint",
      "View",
      "Share",
      "More actions",
    ]);
    expect(screen.getByRole("button", { name: "Share" }).textContent).toBe("Share");
    expect(hidden(within(screen.getByRole("button", { name: "View" })).getByText("View"))).toBe(false);
    expect(screen.getByRole("button", { name: "Group on or off" }).textContent).toContain("Group");
    expect(screen.getByRole("button", { name: "Order by" }).textContent).toBe("Order by");
    // Fit, Redo, Undo, the shortcuts and Sign in are the ⋯'s.
    fireEvent.click(overflowButton());
    expect(rowNames()).toEqual(["Undo", "Redo", "Frame selection or fit graph", "Keyboard shortcuts", "Sign in"]);
    expect(overflowButton().hasAttribute("data-tour-folded")).toBe(false);
  });

  it("shows the words of Group, Order by and View from 80 rem, and icons below", () => {
    renderAt(79.9);
    expect(hidden(within(screen.getByRole("button", { name: "View" })).getByText("View"))).toBe(true);
    cleanup();
    renderAt(80);
    expect(hidden(within(screen.getByRole("button", { name: "View" })).getByText("View"))).toBe(false);
  });

  // Ticket 073: in a 21.9 rem top row (a 374 px Scene at a 16 px root, a narrow desktop pane) the command
  // palette's button is on the bar (20 rem); Share (33), Order by (27.5) and Undo are rows.
  it("at 21.9 rem (a narrow pane) the command palette's button is on the bar, and Share and Order by are rows", () => {
    renderAt(21.9);
    expect(barNames()).toEqual(["Command palette", "Group on or off", "Grouping options", "View", "More actions"]);
    fireEvent.click(overflowButton());
    expect(rowNames().slice(0, 2)).toEqual(["Share", "Order by"]);
  });

  // Ticket 073 fix round 1: a phone's root is 13 px (`index.css`), so a 375 px phone's top row is
  // (375 - 19.5) / 13 = 27.35 rem. It keeps the palette's button and Undo (a phone has no Cmd-Z); Share, Fit and
  // Order by (27.5 rem) are rows of the ⋯ there, and on a 390 px phone (28.5 rem) Order by is on the bar.
  it("on a 375 px phone (27.35 rem at its 13 px root) the bar has the palette's button and Undo", () => {
    asPhone();
    renderAt((375 - 19.5) / 13);
    expect(barNames()).toEqual(["Command palette", "Undo", "Group", "View", "More actions"]);
    fireEvent.click(overflowButton());
    expect(rowNames().slice(0, 2)).toEqual(["Share", "Order by"]);
    expect(rowNames()).toContain("Frame selection or fit graph");
    expect(rowNames()).toContain("Redo");
    expect(rowNames()).not.toContain("Undo");
  });

  it("on a 390 px phone (28.5 rem at its 13 px root) the bar also has Order by, and the menu does not", () => {
    asPhone();
    renderAt((390 - 19.5) / 13);
    expect(barNames()).toEqual(["Command palette", "Undo", "Group", "Order by", "Blueprint", "View", "More actions"]);
    fireEvent.click(overflowButton());
    expect(rowNames()[0]).toBe("Share");
    expect(rowNames()).not.toContain("Order by");
  });

  // A 1024 px window with Panels docked: about 37.4 rem. Share, Order by and the palette's button are on the bar.
  it("in a 1024 px docked Scene (37.4 rem) has the palette's button, Group, Order by, View and Share", () => {
    renderAt(37.4);
    expect(barNames()).toEqual(["Command palette", "Group on or off", "Grouping options", "Order by", "Blueprint", "View", "Share", "More actions"]);
  });

  it("folds Share into the overflow under 33 rem", () => {
    renderAt(32.9);
    expect(within(toolbar()).queryByRole("button", { name: "Share" })).toBeNull();
    cleanup();
    renderAt(33);
    expect(within(toolbar()).getByRole("button", { name: "Share" })).toBeTruthy();
  });

  it("shows Share as its icon below 48.5 rem and with its word from 48.5 (F10)", () => {
    renderAt(48.4);
    const share = screen.getByRole("button", { name: "Share" });
    expect(hidden(within(share).getByText("Share"))).toBe(true);
    cleanup();
    renderAt(48.5);
    expect(hidden(within(screen.getByRole("button", { name: "Share" })).getByText("Share"))).toBe(false);
  });

  it("in a 584 px Scene (about 34 rem) keeps the View menu, with the moved rows and no Arrangement or Panels", () => {
    renderAt((584 - 32) / 16);
    const view = screen.getByRole("button", { name: "View" });
    expect(hidden(view)).toBe(false);
    expect(view.className).toContain("shrink-0");
    expect(screen.queryByRole("button", { name: "Capture block" })).toBeNull();

    fireEvent.click(view);
    const menu = screen.getByRole("dialog", { name: "View options" });
    expect(menu.querySelector('section[aria-label="Actions"]')).toBeNull();
    expect(within(menu).queryByRole("button", { name: "Capture block" })).toBeNull();
    expect(within(menu).queryByRole("switch", { name: "Blueprint" })).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Arrangement" })).toBeNull();
    expect(screen.queryByRole("list", { name: "Panels" })).toBeNull();
  });

  describe("the overflow tour anchor (R35)", () => {
    it("names the command palette and Share while both are folded", () => {
      renderAt(17.25);
      expect(overflowButton().getAttribute("data-tour-folded")).toBe("command-palette share blueprint-toggle");
    });

    it("names only what is folded: Share at 21.9 (the palette is on the bar), nothing from 33", () => {
      renderAt(21.9);
      expect(overflowButton().getAttribute("data-tour-folded")).toBe("share blueprint-toggle");
      cleanup();
      renderAt(33);
      expect(overflowButton().hasAttribute("data-tour-folded")).toBe(false);
    });
  });

  it("has no rule between segments: the bar's gap separates them, so the budget counts all of the bar (fix round 1)", () => {
    for (const rem of [17.25, 30.1, 90]) {
      renderAt(rem);
      expect(toolbar().querySelector("span[aria-hidden='true'].w-px")).toBeNull();
      cleanup();
    }
  });

  it("closes the More actions menu when its Fit row runs", () => {
    fitCalls.count = 0;
    renderAt(17.25);
    fireEvent.click(overflowButton());
    fireEvent.click(within(screen.getByRole("dialog", { name: "More actions" })).getByRole("button", { name: "Frame selection or fit graph" }));
    expect(fitCalls.count).toBe(1);
    expect(screen.queryByRole("dialog", { name: "More actions" })).toBeNull();
  });

  describe("what the overflow holds at every width", () => {
    it("opens the keyboard cheatsheet, and leads to Sign in", () => {
      renderAt(88);
      fireEvent.click(overflowButton());
      const menu = screen.getByRole("dialog", { name: "More actions" });
      fireEvent.click(within(menu).getByRole("button", { name: "Keyboard shortcuts" }));
      expect(useCheatsheetStore.getState().isOpen).toBe(true);
      expect(within(menu).getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/login");
    });

    // Order by folds under 27.5 rem: its row opens the command palette with the verb typed, so the next
    // word is the field.
    it("has an Order by row that opens the command palette with 'order by ' typed", () => {
      useCommandPaletteStore.setState({ isOpen: false, query: "" });
      renderAt(21.9);
      expect(within(toolbar()).queryByRole("button", { name: "Order by" })).toBeNull();
      fireEvent.click(overflowButton());
      fireEvent.click(within(screen.getByRole("dialog", { name: "More actions" })).getByRole("button", { name: "Order by" }));
      expect(useCommandPaletteStore.getState().isOpen).toBe(true);
      expect(useCommandPaletteStore.getState().query).toBe("order by ");
      expect(screen.queryByRole("dialog", { name: "More actions" })).toBeNull();
      useCommandPaletteStore.setState({ isOpen: false, query: "" });
    });

    it("puts the Account menu in the menu when signed in", () => {
      auth.session = { user: { name: "Ada Lovelace", email: "ada@example.com" } };
      renderAt(88);
      fireEvent.click(overflowButton());
      const account = within(screen.getByRole("dialog", { name: "More actions" })).getByRole("button", {
        name: /^Account: Ada Lovelace/,
      });
      expect(account.textContent).toContain("Ada Lovelace");
      fireEvent.click(account);
      expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
    });
  });

  it("never shrinks the View button in the docked bar", () => {
    renderAt(44);
    expect(screen.getByRole("button", { name: "View" }).className).toContain("shrink-0");
  });
});
