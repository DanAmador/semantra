// @vitest-environment jsdom
// Ticket 082. jsdom has no layout, so these pin the classes that carry it; the live check at
// 1440 and 375 wide measures the rects.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { CommandPalette } from "./CommandPalette";
import { useCommandPaletteStore } from "./commandPaletteStore";

import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

describe("CommandPalette layout", () => {
  beforeEach(() => {
    useCommandPaletteStore.getState().close();
    useCommandPaletteStore.getState().open({});
  });

  afterEach(() => {
    cleanup();
    useCommandPaletteStore.getState().close();
  });

  it("anchors the pop-up's top edge, so the search box stays put while the list grows", () => {
    render(<CommandPalette sourceId="test-source" />);
    const dialog = screen.getByRole("dialog", { name: "Command palette" });

    expect(dialog.className).not.toContain("top-[50%]");
    expect(dialog.className).not.toContain("translate-y-[-50%]");
    expect(dialog.className).toMatch(/(^|\s)top-\[/);
  });

  it("leaves the composer row room for the Close X, so it never covers the Ask pill", () => {
    render(<CommandPalette sourceId="test-source" />);
    const row = document.querySelector("[data-palette-composer]");

    expect(row).not.toBeNull();
    expect(row?.className).toMatch(/pr-(7|8|9|10)\b/);
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
  });
});
