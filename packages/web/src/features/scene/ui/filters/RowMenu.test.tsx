// @vitest-environment jsdom
// A row's menu is a Popover (role="dialog"), not a Radix ContextMenu (scene-chrome R18, CR18):
// over the live Scene a `role="menu"` portalled out loses Escape to the Scene, which also clears
// the selection (AGENTS.md #195, #202). The Escape test installs the real `sceneShortcuts`
// handler, so it can fail.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RowMenu, RowMenuItem } from "./RowMenu";

import { useKeyboardAdapter } from "@/features/interaction/adapters/useKeyboardAdapter";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

const Keyboard = () => {
  useKeyboardAdapter();
  return null;
};

let picked = 0;

const Rows = () => (
  <ul>
    <RowMenu label="depicts" trigger={<button type="button" data-row-main>depicts</button>}>
      <RowMenuItem onSelect={() => (picked += 1)}>Hide depicts</RowMenuItem>
    </RowMenu>
    <RowMenu label="contains" trigger={<button type="button" data-row-main>contains</button>}>
      <RowMenuItem onSelect={() => undefined}>Hide contains</RowMenuItem>
    </RowMenu>
  </ul>
);

const dialog = (name: string) => screen.queryByRole("dialog", { name });

beforeEach(() => {
  picked = 0;
  useSelectionStore.getState().clear();
});
afterEach(() => cleanup());

describe("RowMenu", () => {
  it("opens on a right-click of the row, and stops the browser's own menu", () => {
    render(<Rows />);
    expect(dialog("depicts options")).toBeNull();
    const row = screen.getByText("depicts").closest("[data-row-menu]")!;
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 4, clientY: 4 });
    act(() => {
      row.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    expect(dialog("depicts options")).not.toBeNull();
    expect(dialog("contains options")).toBeNull();
  });

  it("opens on the ContextMenu key and on Shift+F10 while the row has focus", () => {
    render(<Rows />);
    const main = screen.getByText("depicts");
    main.focus();
    fireEvent.keyDown(main, { key: "ContextMenu" });
    expect(dialog("depicts options")).not.toBeNull();
    cleanup();

    render(<Rows />);
    const other = screen.getByText("contains");
    other.focus();
    fireEvent.keyDown(other, { key: "F10", shiftKey: true });
    expect(dialog("contains options")).not.toBeNull();
  });

  it("opens from the row's ⋯ button, named for the row, which is there for a coarse pointer too", () => {
    render(<Rows />);
    const more = screen.getByRole("button", { name: "depicts options" });
    expect(more.className).toContain("[@media(pointer:coarse)]:opacity-100");
    expect(more.className).toContain("group-hover/row:opacity-100");
    expect(more.className).toContain("group-focus-within/row:opacity-100");
    fireEvent.click(more);
    expect(dialog("depicts options")).not.toBeNull();
  });

  it("closes once an item is picked, and runs it", () => {
    render(<Rows />);
    fireEvent.click(screen.getByRole("button", { name: "depicts options" }));
    fireEvent.click(screen.getByRole("button", { name: "Hide depicts" }));
    expect(picked).toBe(1);
    expect(dialog("depicts options")).toBeNull();
  });

  it("Escape closes it and puts focus back on the row", async () => {
    render(<Rows />);
    const main = screen.getByText("depicts");
    main.focus();
    fireEvent.keyDown(main, { key: "F10", shiftKey: true });
    const menu = dialog("depicts options")!;
    expect(menu).not.toBeNull();
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(dialog("depicts options")).toBeNull();
    // Radix hands focus back a tick after the content unmounts.
    await waitFor(() => expect(document.activeElement).toBe(main));
  });

  it("Escape closes it from the ⋯ button's menu and focus goes back to that button", async () => {
    render(<Rows />);
    const more = screen.getByRole("button", { name: "depicts options" });
    more.focus();
    fireEvent.click(more);
    fireEvent.keyDown(dialog("depicts options")!, { key: "Escape" });
    expect(dialog("depicts options")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(more));
  });

  it("leaves Escape to the menu: the Scene's selection stays (#195, #202)", () => {
    useSelectionStore.getState().applyNodes(new Set(["n1"]));
    const dispatch = vi.spyOn(useInteractionHubStore.getState(), "dispatch");
    render(
      <>
        <Keyboard />
        <Rows />
      </>
    );
    const main = screen.getByText("depicts");
    main.focus();
    fireEvent.keyDown(main, { key: "F10", shiftKey: true });
    const menu = dialog("depicts options")!;

    act(() => {
      menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    // The Scene's capture handler did not take the key (no clear intent, selection intact), so
    // the menu closed on its own Escape. (Radix prevents the default of a key it dismisses on, so
    // `defaultPrevented` cannot tell the two apart.)
    expect(dispatch).not.toHaveBeenCalled();
    expect(useSelectionStore.getState().nodes.has("n1")).toBe(true);
    expect(dialog("depicts options")).toBeNull();

    // Control: the same handler, on the Scene itself, takes Escape and clears the selection.
    const onScene = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => {
      document.body.dispatchEvent(onScene);
    });
    expect(onScene.defaultPrevented).toBe(true);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch.mock.calls[0]![1]).toMatchObject({ type: "clear" });
    dispatch.mockRestore();
  });
});
