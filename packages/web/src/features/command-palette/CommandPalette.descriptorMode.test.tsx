// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CommandPaletteContent } from "./CommandPalette";
import { useCommandPaletteStore } from "./commandPaletteStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useViewportControlsStore } from "@/shared/store/viewportControlsStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

// Registry descriptors surface as top-of-list template rows that switch the palette into a descriptor-driven mode; clicking one enters that mode.
describe("CommandPalette descriptor mode entry (UX5-M1)", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useCommandPaletteStore.getState().close();
  });

  afterEach(() => {
    useViewportControlsStore.getState().setPower(false);
    cleanup();
    useCommandPaletteStore.getState().close();
    vi.restoreAllMocks();
  });

  const renderPalette = () => {
    useViewportControlsStore.getState().setPower(true);
    let query = "";
    const setQuery = vi.fn((next: string) => {
      query = next;
    });
    render(
      <CommandPaletteContent
        sourceId="test-source"
        query={query}
        setQuery={setQuery}
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
      />
    );
  };

  // `structural-rag`/`structural-embedding` no longer exist, so this pins descriptor mode against a surviving multi-field descriptor instead.
  const rowByHint = (hint: string): HTMLElement => {
    const row = screen
      .getAllByText(hint)
      .map((el) => el.closest("[cmdk-item]"))
      .find((el): el is HTMLElement => el !== null);
    expect(row).toBeTruthy();
    return row!;
  };

  it("clicking a descriptor row enters its descriptor mode", () => {
    renderPalette();

    fireEvent.click(rowByHint("Color, hide, or resize nodes"));

    expect(useCommandPaletteStore.getState().descriptorId).toBe("effect-all");
    expect(useCommandPaletteStore.getState().mode).toBeNull();
  });

  it("entering a descriptor mode renders one control per declared field", () => {
    renderPalette();

    fireEvent.click(rowByHint("Color, hide, or resize one kind of node"));

    expect(useCommandPaletteStore.getState().descriptorId).toBe("effect-by-kind");
    // The descriptor form replaces the free-text input region, rendering exactly
    // the fields the descriptor declares (`fields: ["kind", "effect"]`).
    expect(screen.getByLabelText("Kind")).toBeTruthy();
    expect(screen.getByLabelText("Effect")).toBeTruthy();
  });
});
