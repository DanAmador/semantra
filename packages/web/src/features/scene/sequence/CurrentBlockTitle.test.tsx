// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CurrentBlockTitle } from "./CurrentBlockTitle";

import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { SCENE_THEMES } from "@/features/scene/canvas/sceneTheme";
import { useThemeStore } from "@/shared/lib/theme/themeStore";


afterEach(() => {
  cleanup();
  useThemeStore.getState().setPreference("system");
});

describe("CurrentBlockTitle", () => {
  beforeEach(() => {
    useSequenceStore.getState().clear();
  });

  it("renders nothing when no sequence exists", () => {
    const { container } = render(<CurrentBlockTitle />);
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing when a sequence exists but no block is current", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: [], label: "Seed" });
    useSequenceStore.getState().setCurrentBlockIndex(null);
    const { container } = render(<CurrentBlockTitle />);
    expect(container.firstChild).toBeNull();
  });

  it("shows the current block's label", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: [], label: "Seed" });
    render(<CurrentBlockTitle />);
    expect(screen.getByText("Seed")).toBeTruthy();
  });

  // Ticket 079: a button is as wide as its text, so the title must be capped by its slot to truncate.
  it("is capped to its slot, so a long title truncates instead of overflowing it", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: [], label: "A very long step title indeed" });
    render(<CurrentBlockTitle />);
    const button = screen.getByRole("button", { name: /Step/ });
    expect(button.className).toContain("max-w-full");
    expect(screen.getByText("A very long step title indeed").className).toContain("truncate");
  });

  it("reads Step N with the title after it, the full title in its tooltip and name", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: [], label: "Seed" });
    useSequenceStore.getState().appendBlock({ id: "b2", enables: [], label: "Grow" });
    useSequenceStore.getState().setCurrentBlockIndex(1);
    render(<CurrentBlockTitle />);
    const button = screen.getByRole("button", { name: "Step 2: Grow" });
    expect(button.textContent).toBe("Step 2Grow");
    expect(button.getAttribute("title")).toBe("Rename this step: Grow");
  });

  it("falls back to the positional name when the block is unlabelled", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: [] });
    render(<CurrentBlockTitle />);
    expect(screen.getByText("Block 1")).toBeTruthy();
  });

  // The tour's blocks carry narration, not labels. The tile already said "The
  // lines are relationships" while this top bar said "Block 2" for the same block.
  it("uses the beat's narration title before the positional fallback, like the tile", () => {
    useSequenceStore.getState().appendBlock({
      id: "b1",
      enables: [],
      narration: { title: "One query, live data", body: "x" },
    });
    render(<CurrentBlockTitle />);
    expect(screen.getByText("One query, live data")).toBeTruthy();
  });

  it("edits inline on click and writes the label to the store", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: [], label: "Seed" });
    render(<CurrentBlockTitle />);
    fireEvent.click(screen.getByRole("button"));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "Grow" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(useSequenceStore.getState().sequences[0]!.blocks[0]!.label).toBe("Grow");
  });

  it("writes the title in the active theme's label ink (#131)", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: [], label: "Seed" });
    const hex = SCENE_THEMES.dark.label.text;
    useThemeStore.getState().setPreference("dark");
    render(<CurrentBlockTitle />);
    const rgb = `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
    expect(screen.getByText("Seed").closest("span")!.style.color).toBe(rgb);
  });

  // Ticket semantra/scene-ux/101: jsdom lays nothing out, so the slot's room is stubbed. The title keeps its place
  // in the layout and its visible width (`clientWidth`) is what the slot leaves it after "Step N" and the padding.
  describe("when the slot is narrow (ticket semantra/scene-ux/101)", () => {
    const LONG = "Load Graphify sample · obsidian-library-linker";
    let slot = 0;
    const room = () => Math.max(0, slot - 12 - 33 - 6);

    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(room);
      vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(() => LONG.length * 7);
    });

    afterEach(() => vi.restoreAllMocks());

    const chip = (label: string) => {
      useSequenceStore.getState().appendBlock({ id: "b1", enables: [], label });
      render(<CurrentBlockTitle />);
      return { title: screen.getByText(label), button: screen.getByRole("button") };
    };

    it("drops the title in a 50px slot, which leaves it a letter, and keeps it in the tooltip and name", () => {
      slot = 50;
      const { title, button } = chip(LONG);
      expect(title.className).toContain("invisible");
      expect(button.textContent).toContain("Step 1");
      expect(button.getAttribute("aria-label")).toBe(`Step 1: ${LONG}`);
      expect(button.getAttribute("title")).toBe(`Rename this step: ${LONG}`);
    });

    it("keeps the title where its room is six characters or more, cut by the slot", () => {
      slot = 12 + 33 + 6 + 60;
      expect(chip(LONG).title.className).not.toContain("invisible");
    });

    it("drops it in a slot that leaves four characters", () => {
      slot = 12 + 33 + 6 + 28;
      expect(chip(LONG).title.className).toContain("invisible");
    });

    it("keeps a title that is not cut at all, however short", () => {
      slot = 12 + 33 + 6 + 28;
      vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(() => 28);
      expect(chip("Seed").title.className).not.toContain("invisible");
    });
  });
});
