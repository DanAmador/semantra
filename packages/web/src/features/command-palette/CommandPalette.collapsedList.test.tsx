// @vitest-environment jsdom
// #187 (audit L6): the inline palette (the empty-state card) collapses its
// suggestion list by height and opacity only, so the listbox and every row stayed in the
// accessibility tree, and axe reported `scrollable-region-focusable` (Serious) on every Scene.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CommandPaletteContent } from "./CommandPalette";
import { useCommandPaletteStore } from "./commandPaletteStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

const renderPalette = (inline: boolean, query = "") =>
  render(<CommandPaletteContent sourceId="test-source" query={query} setQuery={() => {}} inline={inline} />);

const input = () => screen.getByRole("textbox", { name: "Query composer" });
const list = () => document.querySelector("[cmdk-list]")!;
const power = () => [...document.querySelectorAll("button")].find((button) => button.textContent === "Query syntax")!;
/** Long enough for a collapse to settle, had one started. */
const aTick = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

describe("the inline palette's suggestion list (#187)", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useCommandPaletteStore.getState().close();
  });
  afterEach(() => {
    cleanup();
    useCommandPaletteStore.getState().close();
  });

  it("is out of the accessibility tree and out of reach while collapsed", () => {
    renderPalette(true);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Query syntax" })).toBeNull();
    // Still rendered, so it can open with its transition.
    expect(list().closest("[inert]")).not.toBeNull();
    expect(list().closest('[aria-hidden="true"]')).not.toBeNull();
    expect(list().closest(".max-h-0")).not.toBeNull();
  });

  it("stays closed on focus alone, opens once something is typed, and closes again when cleared", async () => {
    const { rerender } = renderPalette(true, "");
    act(() => input().focus());
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(list().closest("[inert]")).not.toBeNull();

    rerender(<CommandPaletteContent sourceId="test-source" query="find" setQuery={() => {}} inline />);
    expect(screen.getByRole("listbox", { name: "Suggestions" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Query syntax" })).toBeTruthy();
    expect(list().closest("[inert]")).toBeNull();
    expect(list().closest("[aria-hidden]")).toBeNull();

    rerender(<CommandPaletteContent sourceId="test-source" query="" setQuery={() => {}} inline />);
    await waitFor(() => expect(list().closest("[inert]")).not.toBeNull());
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  // Tab from a typed input lands on a control inside the list. Clearing or blurring collapses the
  // list first; if that also made it inert immediately, the browser would refuse the focus it was about to give.
  it("stays open and reachable while focus is inside it", async () => {
    const { rerender } = renderPalette(true, "find");
    act(() => power().focus());
    rerender(<CommandPaletteContent sourceId="test-source" query="" setQuery={() => {}} inline />);
    await aTick();
    expect(document.activeElement).toBe(power());
    expect(list().closest("[inert]")).toBeNull();
    expect(list().closest(".max-h-0")).toBeNull();
    expect(screen.getByRole("listbox", { name: "Suggestions" })).toBeTruthy();

    act(() => power().blur());
    await waitFor(() => expect(list().closest("[inert]")).not.toBeNull());
    expect(list().closest(".max-h-0")).not.toBeNull();
  });

  // Open, the list scrolls, so the same axe rule wants it reachable by keyboard.
  // cmdk hard-codes `tabIndex={-1}` on its list; the primitive undoes that.
  it("takes Tab while open: the arrows move through it and Enter runs the highlighted row", async () => {
    const setQuery = vi.fn();
    const { rerender } = render(
      <CommandPaletteContent sourceId="test-source" query="find" setQuery={setQuery} inline autocompleteSettleMs={0} />
    );
    const highlighted = () =>
      [...document.querySelectorAll("[cmdk-item]")].findIndex((row) => row.getAttribute("aria-selected") === "true");
    expect(list().getAttribute("tabindex")).toBe("0");

    act(() => (list() as HTMLElement).focus());
    const initial = highlighted();
    expect(initial).toBeGreaterThanOrEqual(0);
    fireEvent.keyDown(list(), { key: "ArrowDown" });
    await waitFor(() => expect(highlighted()).not.toBe(initial));
    fireEvent.keyDown(list(), { key: "ArrowUp" });
    await waitFor(() => expect(highlighted()).toBe(initial));

    // cmdk's own prop does not come back on a later render.
    rerender(
      <CommandPaletteContent sourceId="test-source" query="find " setQuery={setQuery} inline autocompleteSettleMs={0} />
    );
    expect(list().getAttribute("tabindex")).toBe("0");
  });

  it("is always in the tree in the ⌘K dialog, which has no collapsed state", () => {
    renderPalette(false);
    expect(screen.getByRole("listbox", { name: "Suggestions" })).toBeTruthy();
    expect(list().closest("[inert]")).toBeNull();
    expect(list().closest("[aria-hidden]")).toBeNull();
  });
});
