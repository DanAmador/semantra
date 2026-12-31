// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CanvasContextMenu, clampMenuPosition, placeBesidePoint } from "./CanvasContextMenu";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useKeyboardAdapter } from "@/features/interaction/adapters/useKeyboardAdapter";
import { useRadialMenuStore } from "@/features/interaction/state/radialMenuStore";
import { clearSelection } from "@/features/interaction/state/selectionActions";
import { addSemanticSinkAt, removeSemanticSink } from "@/features/scene/ui/semanticSinkInteractions";

/** Opens the canvas menu at a screen point, wrapped in `act` since the store mutation happens outside any React event handler. */
const openCanvasMenuAt = (x: number, y: number) => {
  act(() => {
    useRadialMenuStore.getState().openMenu({ x: 0, y: 0, z: 0 }, { x, y }, "canvas");
  });
};

afterEach(() => {
  cleanup();
  useRadialMenuStore.setState({
    isOpen: false,
    worldPosition: { x: 0, y: 0, z: 0 },
    screenPosition: { x: 0, y: 0 },
    mode: null,
    currentPriority: 0,
    currentOpenedAt: null,
    targetId: null,
    targetData: null,
    pendingMenus: [],
  });
});

describe("clampMenuPosition", () => {
  it("leaves the position alone when the menu comfortably fits", () => {
    const result = clampMenuPosition({ x: 100, y: 100 }, { width: 180, height: 140 }, { width: 1440, height: 900 });
    expect(result).toEqual({ left: 100, top: 100 });
  });

  it("flips left of the cursor when it would overflow the right edge", () => {
    const result = clampMenuPosition({ x: 1400, y: 100 }, { width: 180, height: 140 }, { width: 1440, height: 900 });
    expect(result.left).toBe(1400 - 180);
  });

  it("flips above the cursor when it would overflow the bottom edge", () => {
    const result = clampMenuPosition({ x: 100, y: 850 }, { width: 180, height: 140 }, { width: 1440, height: 900 });
    expect(result.top).toBe(850 - 140);
  });

  it("flips both axes for a bottom-right corner click, and the result fits entirely on screen — 1440x900", () => {
    const size = { width: 180, height: 140 };
    const viewport = { width: 1440, height: 900 };
    const result = clampMenuPosition({ x: 1430, y: 890 }, size, viewport);
    expect(result.left + size.width).toBeLessThanOrEqual(viewport.width);
    expect(result.top + size.height).toBeLessThanOrEqual(viewport.height);
    expect(result.left).toBeGreaterThanOrEqual(0);
    expect(result.top).toBeGreaterThanOrEqual(0);
  });

  it("flips both axes for a bottom-right corner click, and the result fits entirely on screen — 1024x768", () => {
    const size = { width: 180, height: 140 };
    const viewport = { width: 1024, height: 768 };
    const result = clampMenuPosition({ x: 1010, y: 760 }, size, viewport);
    expect(result.left + size.width).toBeLessThanOrEqual(viewport.width);
    expect(result.top + size.height).toBeLessThanOrEqual(viewport.height);
    expect(result.left).toBeGreaterThanOrEqual(0);
    expect(result.top).toBeGreaterThanOrEqual(0);
  });

  it("clamps (never places off-screen) even when the menu itself is bigger than the viewport", () => {
    const result = clampMenuPosition(
      { x: 500, y: 400 },
      { width: 2000, height: 1000 },
      { width: 1024, height: 768 }
    );
    expect(result.left).toBe(8); // margin floor: flip would go further negative, so it clamps instead
    expect(result.top).toBe(8);
  });
});

describe("placeBesidePoint", () => {
  it("opens to the right of the magnet when wide enough, keeping clear of it", () => {
    const point = { x: 400, y: 300 };
    const size = { width: 280, height: 220 };
    const result = placeBesidePoint(point, size, { width: 1280, height: 800 });
    expect(result.left).toBeGreaterThan(point.x);
    expect(result.left + size.width).toBeLessThanOrEqual(1280 - 8);
  });

  it("opens to the left of the magnet near the right edge without covering it", () => {
    const point = { x: 1100, y: 300 };
    const size = { width: 280, height: 220 };
    const result = placeBesidePoint(point, size, { width: 1280, height: 800 });
    expect(result.left + size.width).toBeLessThan(point.x);
    expect(result.left).toBeGreaterThanOrEqual(8);
  });

  it("opens below or above the magnet in a 300 px pane so the magnet stays visible", () => {
    const size = { width: 276, height: 220 };
    const viewport = { width: 300, height: 600 };

    const upper = placeBesidePoint({ x: 150, y: 180 }, size, viewport);
    expect(upper.top).toBeGreaterThan(180);
    expect(upper.left).toBeGreaterThanOrEqual(8);
    expect(upper.left + size.width).toBeLessThanOrEqual(300 - 8);

    const lower = placeBesidePoint({ x: 150, y: 450 }, size, viewport);
    expect(lower.top + size.height).toBeLessThan(450);
    expect(lower.top).toBeGreaterThanOrEqual(8);
  });

  it("clears the whole circle and long name when the far end of the name is clicked", () => {
    const anchor = { left: 32, right: 235, top: 90, bottom: 270 };
    const size = { width: 276, height: 220 };
    const pane = { width: 300, height: 660 };
    const result = placeBesidePoint({ x: 230, y: 100 }, size, pane, 8, 8, anchor);
    expect(result.top).toBeGreaterThanOrEqual(anchor.bottom + 8);
    expect(result.top + size.height).toBeLessThanOrEqual(pane.height - 8);
  });

  it("clears the name's full width when the editor fits beside it", () => {
    const anchor = { left: 360, right: 610, top: 120, bottom: 260 };
    const size = { width: 280, height: 220 };
    const result = placeBesidePoint({ x: 365, y: 140 }, size, { width: 1200, height: 700 }, 8, 8, anchor);
    expect(result.left).toBeGreaterThanOrEqual(anchor.right + 8);
  });

  it("stays inside an offset 300 px sidebar pane without covering the magnet", () => {
    const size = { width: 280, height: 200 };
    const pane = { left: 600, top: 40, width: 300, height: 660 };
    const point = { x: 735, y: 190 };

    const result = placeBesidePoint(point, size, pane);
    expect(result.left).toBeGreaterThanOrEqual(pane.left + 8);
    expect(result.left + size.width).toBeLessThanOrEqual(pane.left + pane.width - 8);
    expect(result.top).toBeGreaterThan(point.y);
  });
});

describe("CanvasContextMenu", () => {
  it("renders nothing when closed", () => {
    render(<CanvasContextMenu />);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("portals the menu to document.body, escaping whatever container it's logically rendered under", () => {
    const appRoot = document.createElement("div");
    appRoot.setAttribute("data-testid", "app-root");
    document.body.appendChild(appRoot);

    render(<CanvasContextMenu />, { container: appRoot });
    openCanvasMenuAt(200, 200);

    const menu = screen.getByRole("menu");
    expect(appRoot.contains(menu)).toBe(false);
    expect(document.body.contains(menu)).toBe(true);

    document.body.removeChild(appRoot);
  });

  it("the canvas menu on an empty Scene is the Add group, one separator, then the Graph group (ticket 049)", () => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    clearSelection("all");
    render(<CanvasContextMenu />);
    openCanvasMenuAt(200, 200);

    const menu = screen.getByRole("menu");
    const rows = Array.from(menu.children).map((child) => (child.classList.contains("h-px") ? "---" : child.textContent));
    // Capture block is the last group (quiet-scene/164), disabled with nothing queried.
    expect(rows).toEqual(["Add", "---", "Collapse all", "---", "Capture block"]);
    expect(screen.getByRole("menuitem", { name: "Capture block" }).hasAttribute("disabled")).toBe(true);
  });

  it("closes on Escape", () => {
    render(<CanvasContextMenu />);
    openCanvasMenuAt(200, 200);
    expect(screen.getByRole("menu")).toBeTruthy();

    fireEvent.keyDown(window, { key: "Escape" });

    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("closes on a real Escape pressed on its first item, with the Scene's key adapter listening (ticket 098)", () => {
    // The adapter takes Escape in the capture phase and stops it, so a key from a menu item never reached the menu's window listener.
    const WithAdapter = () => {
      useKeyboardAdapter();
      return <CanvasContextMenu />;
    };
    render(<WithAdapter />);
    openCanvasMenuAt(200, 200);
    const first = screen.getByRole("menu").querySelector<HTMLButtonElement>("button:not(:disabled)")!;
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(first, { key: "Escape" });

    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("focuses the first enabled item automatically when opened", () => {
    render(<CanvasContextMenu />);
    openCanvasMenuAt(200, 200);

    const menu = screen.getByRole("menu");
    const buttons = menu.querySelectorAll("button:not(:disabled)");
    expect(buttons.length).toBeGreaterThan(0);
    expect(document.activeElement).toBe(buttons[0]);
  });

  it("ArrowDown/ArrowUp move focus through the items, wrapping at each end", () => {
    render(<CanvasContextMenu />);
    // Node mode always renders several enabled items (Explore, Pin, Find
    // path, Hide) regardless of whether the target id exists in the brain,
    // unlike the default (empty-graph) canvas menu, which has only one
    // enabled item to navigate between.
    act(() => {
      useRadialMenuStore
        .getState()
        .openMenu({ x: 0, y: 0, z: 0 }, { x: 200, y: 200 }, "node", "test-node");
    });

    const menu = screen.getByRole("menu");
    const buttons = Array.from(menu.querySelectorAll("button:not(:disabled)"));
    expect(buttons.length).toBeGreaterThanOrEqual(2);

    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(buttons[1]);

    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(document.activeElement).toBe(buttons[0]);

    // Wraps backward from the first item to the last.
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(document.activeElement).toBe(buttons[buttons.length - 1]);
  });

  it("every menu item carries role=menuitem inside role=menu", () => {
    render(<CanvasContextMenu />);
    act(() => {
      useRadialMenuStore
        .getState()
        .openMenu({ x: 0, y: 0, z: 0 }, { x: 200, y: 200 }, "node", "test-node");
    });

    const menu = screen.getByRole("menu");
    const items = screen.getAllByRole("menuitem");
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) expect(menu.contains(item)).toBe(true);
  });

  // Fix round 2: the menu focuses its first item on open but previously never
  // returned focus anywhere on close, so it always landed on <body> —
  // silently breaking any focus-gated shortcut (#69's arrow-walk) for the
  // rest of the session.
  describe("focus restore on close", () => {
    it("restores focus to whatever had it before the menu opened — Escape", () => {
      const trigger = document.createElement("button");
      document.body.appendChild(trigger);
      trigger.focus();
      expect(document.activeElement).toBe(trigger);

      render(<CanvasContextMenu />);
      openCanvasMenuAt(200, 200);
      expect(document.activeElement).not.toBe(trigger); // moved to the first item

      fireEvent.keyDown(window, { key: "Escape" });

      expect(document.activeElement).toBe(trigger);
      document.body.removeChild(trigger);
    });

    it("restores focus to whatever had it before the menu opened — choosing an item", () => {
      const trigger = document.createElement("button");
      document.body.appendChild(trigger);
      trigger.focus();

      render(<CanvasContextMenu />);
      act(() => {
        useRadialMenuStore
          .getState()
          .openMenu({ x: 0, y: 0, z: 0 }, { x: 200, y: 200 }, "node", "test-node");
      });

      const menu = screen.getByRole("menu");
      const [firstItem] = Array.from(menu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
      act(() => {
        firstItem!.click();
      });

      expect(screen.queryByRole("menu")).toBeNull();
      expect(document.activeElement).toBe(trigger);
      document.body.removeChild(trigger);
    });

    it("does not throw if the previously-focused element was removed from the document while the menu was open", () => {
      const trigger = document.createElement("button");
      document.body.appendChild(trigger);
      trigger.focus();

      render(<CanvasContextMenu />);
      openCanvasMenuAt(200, 200);

      document.body.removeChild(trigger); // gone before the menu closes

      expect(() => {
        fireEvent.keyDown(window, { key: "Escape" });
      }).not.toThrow();
      expect(screen.queryByRole("menu")).toBeNull();
    });

    it("falls back to document.body harmlessly when nothing had focus before opening", () => {
      (document.activeElement as HTMLElement | null)?.blur?.();
      render(<CanvasContextMenu />);
      openCanvasMenuAt(200, 200);

      expect(() => {
        fireEvent.keyDown(window, { key: "Escape" });
      }).not.toThrow();
      expect(screen.queryByRole("menu")).toBeNull();
    });

    // Fix round 3: some items deliberately hand focus off elsewhere as part
    // of what they do ("Find path to..."/"Find path from here..." focus the
    // palette/path composer's own input) — restoring over that would leave
    // the visitor unable to type into what the item just opened.
    it("leaves focus alone on close when an item's action already moved it elsewhere before onClose", () => {
      const trigger = document.createElement("button");
      document.body.appendChild(trigger);
      trigger.focus();

      render(<CanvasContextMenu />);
      openCanvasMenuAt(200, 200);
      expect(document.activeElement).not.toBe(trigger); // moved to the first item

      const outsideInput = document.createElement("input");
      document.body.appendChild(outsideInput);

      // Simulates an item's onClick: it focuses whatever it just opened (the
      // palette/path composer's input here), synchronously before calling
      // onClose(), which is what actually unmounts this menu.
      act(() => {
        outsideInput.focus();
        useRadialMenuStore.getState().closeMenu();
      });

      expect(screen.queryByRole("menu")).toBeNull();
      expect(document.activeElement).toBe(outsideInput);

      document.body.removeChild(trigger);
      document.body.removeChild(outsideInput);
    });
  });
});

// Obsidian goes back to the last note on an Escape that reaches `window` unmarked (ticket 316).
describe("CanvasContextMenu owns Escape while open (ticket 316)", () => {
  const WithSceneKeys = () => {
    useKeyboardAdapter();
    return <CanvasContextMenu />;
  };

  it.each(["its first item", "the body"])("closes on Escape pressed on %s, and the key goes no further", (from) => {
    const heard = vi.fn();
    window.addEventListener("keydown", heard);
    try {
      render(<WithSceneKeys />);
      openCanvasMenuAt(10, 10);
      const target = from === "the body" ? document.body : (document.activeElement as Element);
      const notHandled = fireEvent.keyDown(target, { key: "Escape" });
      expect(screen.queryByRole("menu")).toBeNull();
      expect(notHandled).toBe(false);
      expect(heard).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", heard);
    }
  });
});

describe("a note's menu over a magnet's circle", () => {
  const ORIGIN = { x: 0, y: 0, z: 0 };

  /** One right-click on a note inside a magnet: the note's menu opens and the magnet's waits behind it. */
  const rightClickBoth = () => {
    const { id } = addSemanticSinkAt(ORIGIN, { openEditor: false });
    const { openMenu } = useRadialMenuStore.getState();
    openMenu(ORIGIN, { x: 10, y: 10 }, "node", "note");
    openMenu(ORIGIN, { x: 10, y: 10 }, "semanticSink", id);
    return id;
  };

  it("opens no menu for a magnet that the picked row took away", () => {
    removeSemanticSink(rightClickBoth());
    useRadialMenuStore.getState().closeMenu();
    expect(useRadialMenuStore.getState()).toMatchObject({ isOpen: false, mode: null, pendingMenus: [] });
  });

  it("still goes on to the menu of a magnet that is there", () => {
    const id = rightClickBoth();
    useRadialMenuStore.getState().closeMenu();
    expect(useRadialMenuStore.getState()).toMatchObject({ isOpen: true, mode: "semanticSink", targetId: id });
    removeSemanticSink(id);
  });
});
