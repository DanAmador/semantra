// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TERRITORY_CARD_DELAY_MS, TerritoryHoverCard } from "./TerritoryHoverCard";
import { useTerritoryHoverStore, type TerritoryHover } from "./territoryHoverStore";

import { useRadialMenuStore } from "@/features/interaction/state/radialMenuStore";

const hover = (overrides: Partial<TerritoryHover> = {}): TerritoryHover => ({
  groupKey: "c:parsing",
  color: "#89a7cd",
  clientX: 120,
  clientY: 80,
  card: {
    name: "Parsing",
    count: 12,
    topMembers: ["AST", "Parser", "Lexer"],
    dominant: { basis: "folder", label: "src", count: 8 },
  },
  named: true,
  ...overrides,
});

describe("TerritoryHoverCard", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useTerritoryHoverStore.getState().setHover(null);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    useTerritoryHoverStore.getState().setHover(null);
    useRadialMenuStore.setState({ isOpen: false, mode: null });
  });

  it("shows nothing while no territory is hovered", () => {
    render(<TerritoryHoverCard />);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("appears about 150 ms after the pointer rests on a Group's name, as one line: name · count", () => {
    render(<TerritoryHoverCard />);
    act(() => useTerritoryHoverStore.getState().setHover(hover()));
    expect(screen.queryByRole("tooltip")).toBeNull();
    act(() => vi.advanceTimersByTime(TERRITORY_CARD_DELAY_MS - 1));
    expect(screen.queryByRole("tooltip")).toBeNull();
    act(() => vi.advanceTimersByTime(1));

    const card = screen.getByRole("tooltip");
    expect(TERRITORY_CARD_DELAY_MS).toBe(150);
    // quiet-scene/136: the most linked members and the folder are the Inspector's, not the card's.
    expect(card.textContent).toBe("Parsing · 12");
    expect(card.textContent).not.toContain("AST");
    expect(card.textContent).not.toContain("src/");
  });

  it("shows nothing over a territory's empty space, however long the pointer rests (quiet-scene/136)", () => {
    render(<TerritoryHoverCard />);
    act(() => useTerritoryHoverStore.getState().setHover(hover({ named: false })));
    act(() => vi.advanceTimersByTime(TERRITORY_CARD_DELAY_MS * 10));
    expect(screen.queryByRole("tooltip")).toBeNull();
    const { named: _named, ...unnamed } = hover();
    act(() => useTerritoryHoverStore.getState().setHover(unnamed));
    act(() => vi.advanceTimersByTime(TERRITORY_CARD_DELAY_MS * 10));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("is not interactive and sits near the cursor", () => {
    render(<TerritoryHoverCard />);
    act(() => useTerritoryHoverStore.getState().setHover(hover()));
    act(() => vi.advanceTimersByTime(TERRITORY_CARD_DELAY_MS));
    const card = screen.getByRole("tooltip");
    expect(card.className).toContain("pointer-events-none");
    expect(card.style.left).toBe("134px");
    expect(card.style.top).toBe("94px");
  });

  it("follows the cursor within the same territory without waiting again", () => {
    render(<TerritoryHoverCard />);
    act(() => useTerritoryHoverStore.getState().setHover(hover()));
    act(() => vi.advanceTimersByTime(TERRITORY_CARD_DELAY_MS));
    act(() => useTerritoryHoverStore.getState().setHover(hover({ clientX: 200, clientY: 90 })));
    expect(screen.getByRole("tooltip").style.left).toBe("214px");
  });

  it("waits again when the cursor crosses into another territory", () => {
    render(<TerritoryHoverCard />);
    act(() => useTerritoryHoverStore.getState().setHover(hover()));
    act(() => vi.advanceTimersByTime(TERRITORY_CARD_DELAY_MS));
    act(() =>
      useTerritoryHoverStore
        .getState()
        .setHover(hover({ groupKey: "c:io", card: { name: "IO", count: 3, topMembers: [], dominant: null } })),
    );
    expect(screen.queryByRole("tooltip")).toBeNull();
    act(() => vi.advanceTimersByTime(TERRITORY_CARD_DELAY_MS));
    expect(screen.getByRole("tooltip").textContent).toBe("IO · 3");
  });

  it("is never rendered while the node or canvas menu is open, and sits below menus", () => {
    render(<TerritoryHoverCard />);
    act(() => useTerritoryHoverStore.getState().setHover(hover()));
    act(() => vi.advanceTimersByTime(TERRITORY_CARD_DELAY_MS));
    const card = screen.getByRole("tooltip");
    // Menus are z-50; the card must sit below them.
    expect(card.className).toContain("z-40");
    expect(card.className).not.toContain("z-[60]");

    act(() => useRadialMenuStore.setState({ isOpen: true, mode: "node" }));
    expect(screen.queryByRole("tooltip")).toBeNull();
    act(() => vi.advanceTimersByTime(TERRITORY_CARD_DELAY_MS * 4));
    expect(screen.queryByRole("tooltip")).toBeNull();

    act(() => useRadialMenuStore.setState({ isOpen: false, mode: null }));
    act(() => vi.advanceTimersByTime(TERRITORY_CARD_DELAY_MS));
    expect(screen.getByRole("tooltip")).toBeTruthy();
  });

  it("hides as soon as the cursor moves out", () => {
    render(<TerritoryHoverCard />);
    act(() => useTerritoryHoverStore.getState().setHover(hover()));
    act(() => vi.advanceTimersByTime(TERRITORY_CARD_DELAY_MS));
    act(() => useTerritoryHoverStore.getState().setHover(null));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
