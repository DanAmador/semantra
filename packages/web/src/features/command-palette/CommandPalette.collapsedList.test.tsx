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

const renderPalette = (inline: boolean) =>
  render(<CommandPaletteContent sourceId="test-source" query="" setQuery={() => {}} inline={inline} />);

const input = () => screen.getByRole("textbox", { name: "Query composer" });
const list = () => document.querySelector("[cmdk-list]")!;
const power = () => document.querySelector<HTMLElement>('button[aria-label="Power mode"]')!;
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
    expect(screen.queryByRole("button", { name: "Power mode" })).toBeNull();
    // Still rendered, so it can open with its transition.
    expect(list().closest("[inert]")).not.toBeNull();
    expect(list().closest('[aria-hidden="true"]')).not.toBeNull();
    expect(list().closest(".max-h-0")).not.toBeNull();
  });

  it("comes back while the input has the keyboard, and goes again when it leaves", async () => {
    renderPalette(true);
    act(() => input().focus());
    expect(screen.getByRole("listbox", { name: "Suggestions" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Power mode" })).toBeTruthy();
    expect(list().closest("[inert]")).toBeNull();
    expect(list().closest("[aria-hidden]")).toBeNull();

    act(() => input().blur());
    await waitFor(() => expect(list().closest("[inert]")).not.toBeNull());
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  // Tab from an empty input lands on a control inside the list. The input's blur collapses the
  // list first; if that also made it inert, the browser would refuse the focus it was about to give.
  it("stays open and reachable while focus is inside it", async () => {
    renderPalette(true);
    act(() => input().focus());
    act(() => power().focus());
    await aTick();
    expect(document.activeElement).toBe(power());
    expect(list().closest("[inert]")).toBeNull();
    expect(list().closest(".max-h-0")).toBeNull();
    expect(screen.getByRole("listbox", { name: "Suggestions" })).toBeTruthy();

    act(() => power().blur());
    await waitFor(() => expect(list().closest("[inert]")).not.toBeNull());
    expect(list().closest(".max-h-0")).not.toBeNull();
  });

  // Open, the list scrolls (eight rows on an empty Scene), so the same axe rule wants it
  // reachable by keyboard. cmdk hard-codes `tabIndex={-1}` on its list; the primitive undoes that.
  it("takes Tab while open: the arrows move through it and Enter runs the highlighted row", async () => {
    const setQuery = vi.fn();
    const { rerender } = render(
      <CommandPaletteContent sourceId="test-source" query="" setQuery={setQuery} inline />
    );
    const highlighted = () =>
      [...document.querySelectorAll("[cmdk-item]")].findIndex((row) => row.getAttribute("aria-selected") === "true");
    act(() => input().focus());
    expect(list().getAttribute("tabindex")).toBe("0");

    act(() => (list() as HTMLElement).focus());
    // The tour leads the empty Scene's list but must be picked; `find` is the row a bare Enter runs.
    expect(highlighted()).toBe(1);
    fireEvent.keyDown(list(), { key: "ArrowDown" });
    await waitFor(() => expect(highlighted()).toBe(2));
    fireEvent.keyDown(list(), { key: "ArrowUp" });
    await waitFor(() => expect(highlighted()).toBe(1));

    fireEvent.keyDown(list(), { key: "Enter" });
    // The empty palette leads with the `find` template, which fills the input.
    expect(setQuery).toHaveBeenCalledWith("find ");

    // cmdk's own prop does not come back on a later render.
    rerender(<CommandPaletteContent sourceId="test-source" query="find " setQuery={setQuery} inline />);
    expect(list().getAttribute("tabindex")).toBe("0");
  });

  it("is always in the tree in the ⌘K dialog, which has no collapsed state", () => {
    renderPalette(false);
    expect(screen.getByRole("listbox", { name: "Suggestions" })).toBeTruthy();
    expect(list().closest("[inert]")).toBeNull();
    expect(list().closest("[aria-hidden]")).toBeNull();
  });
});
