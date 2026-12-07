// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BlockThumbnail } from "./BlockThumbnail";

vi.mock("@/features/scene/graph/style/graphVisualStyleStore", () => ({
  getNodeTypeColor: (kind: string) => (kind === "human" ? "#2ABFD4" : "#699EF5"),
}));

const block = { id: "b1", label: "Seed", enables: ["a", "b"] };
const stats = { nodes: 47, edges: 88, kinds: [{ kind: "human", count: 47 }] };

afterEach(cleanup);

describe("BlockThumbnail", () => {
  it("shows counts as data literals once the block has run", () => {
    render(
      <BlockThumbnail block={block} index={0} stats={stats} isCurrent={false} onSelect={vi.fn()} />,
    );
    expect(screen.getByText("47n")).toBeTruthy();
    expect(screen.getByText("88e")).toBeTruthy();
  });

  it("shows label and query count only for an unvisited block", () => {
    render(<BlockThumbnail block={block} index={0} isCurrent={false} onSelect={vi.fn()} />);
    expect(screen.getByText("2 queries")).toBeTruthy();
    expect(screen.queryByText(/n$/)).toBeNull();
  });

  // Review M3 (and the brief's own repro): tour beats 1 and 5 and most captures
  // declare exactly one query, and read "1 queries".
  it("says 1 query, not 1 queries, in both the tile and its accessible name", () => {
    render(
      <BlockThumbnail
        block={{ id: "b1", enables: ["a"] }}
        index={0}
        isCurrent={false}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText("1 query")).toBeTruthy();
    expect(screen.getByRole("button").getAttribute("aria-label")).toBe(
      "Block 1. 1 query, not yet visited.",
    );
  });

  it("marks the current block for assistive tech", () => {
    render(
      <BlockThumbnail block={block} index={2} stats={stats} isCurrent onSelect={vi.fn()} />,
    );
    expect(screen.getByRole("button").getAttribute("aria-current")).toBe("step");
  });

  it("reports its index on click", () => {
    const onSelect = vi.fn();
    render(<BlockThumbnail block={block} index={3} isCurrent={false} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onSelect).toHaveBeenCalledWith(3);
  });

  it("falls back to a positional label when the block has none", () => {
    render(
      <BlockThumbnail
        block={{ id: "b2", enables: [] }}
        index={1}
        isCurrent={false}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText("Block 2")).toBeTruthy();
  });

  it("surfaces a partially failed block", () => {
    render(
      <BlockThumbnail
        block={block}
        index={0}
        stats={stats}
        isCurrent={false}
        failedHandles={["b"]}
        onSelect={vi.fn()}
      />,
    );
    // Asserted on the accessible name, not a `title`. The original version of this
    // test pinned `getByTitle`, which codified the very defect the accessibility
    // audit flagged: a title-only pip is not reliably announced.
    expect(screen.getByRole("button").getAttribute("aria-label")).toMatch(
      /1 of this block's queries failed to load\./,
    );
  });
});

describe("BlockThumbnail rename", () => {
  it("opens a context menu with Rename on right-click", () => {
    render(
      <BlockThumbnail
        block={block}
        index={0}
        isCurrent={false}
        onSelect={vi.fn()}
        onRename={vi.fn()}
      />,
    );
    fireEvent.contextMenu(screen.getByRole("button"));
    expect(screen.getByText("Rename")).toBeTruthy();
  });

  it("swaps the label for an editor when Rename is chosen, without selecting the block", () => {
    // Renaming must never move the scene: choosing Rename on a block you are not
    // standing on must not fire onSelect.
    const onSelect = vi.fn();
    render(
      <BlockThumbnail
        block={block}
        index={0}
        isCurrent={false}
        onSelect={onSelect}
        onRename={vi.fn()}
      />,
    );
    fireEvent.contextMenu(screen.getByRole("button"));
    fireEvent.click(screen.getByText("Rename"));
    expect(screen.getByRole("textbox")).toBeTruthy();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("reports the new label on commit", () => {
    const onRename = vi.fn();
    render(
      <BlockThumbnail
        block={block}
        index={0}
        isCurrent={false}
        onSelect={vi.fn()}
        onRename={onRename}
      />,
    );
    fireEvent.contextMenu(screen.getByRole("button"));
    fireEvent.click(screen.getByText("Rename"));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "Grow the graph" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onRename).toHaveBeenCalledWith("b1", "Grow the graph");
  });

  it("keeps a visible focus ring class so keyboard traversal is not invisible", () => {
    render(<BlockThumbnail block={block} index={0} isCurrent={false} onSelect={vi.fn()} />);
    expect(screen.getByRole("button").className).toMatch(/focus-visible:/);
  });
});

describe("BlockThumbnail block operations", () => {
  it("opens a context menu with all edit actions", () => {
    render(
      <BlockThumbnail
        block={block}
        index={0}
        isCurrent={false}
        onSelect={vi.fn()}
        onRename={vi.fn()}
        onRecapture={vi.fn()}
        onMoveLeft={vi.fn()}
        onMoveRight={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    fireEvent.contextMenu(screen.getByRole("button"));
    expect(screen.getByText("Rename")).toBeTruthy();
    expect(screen.getByText("Update block")).toBeTruthy();
    expect(screen.getByText("Move left")).toBeTruthy();
    expect(screen.getByText("Move right")).toBeTruthy();
    expect(screen.getByText("Delete")).toBeTruthy();
  });

  it("Update block calls onRecapture with the block id, without selecting the block", () => {
    const onRecapture = vi.fn();
    const onSelect = vi.fn();
    render(
      <BlockThumbnail
        block={block}
        index={0}
        isCurrent
        onSelect={onSelect}
        onRecapture={onRecapture}
      />,
    );
    fireEvent.contextMenu(screen.getByRole("button"));
    fireEvent.click(screen.getByText("Update block"));
    expect(onRecapture).toHaveBeenCalledWith("b1");
    expect(onSelect).not.toHaveBeenCalled();
  });

  // Review M4. Update block writes the CURRENT scene into a block. Offered on
  // any tile, right clicking tile 3 while viewing tile 1 silently copied tile
  // 1's scene into tile 3, with no undo. It is only offered on the tile whose
  // scene is on screen, and says how to update any other.
  it("offers Update block only on the current tile, and says why elsewhere", () => {
    const onRecapture = vi.fn();
    render(
      <BlockThumbnail
        block={block}
        index={0}
        isCurrent={false}
        onSelect={vi.fn()}
        onRecapture={onRecapture}
      />,
    );
    fireEvent.contextMenu(screen.getByRole("button"));
    const item = screen.getByText("Update block").closest('[role="menuitem"]')!;
    expect(item.getAttribute("data-disabled")).not.toBeNull();
    expect(item.textContent).toContain("Open this block to update it");

    fireEvent.click(item);
    expect(onRecapture).not.toHaveBeenCalled();
  });

  it("calls onMoveLeft with the block id, without selecting the block", () => {
    const onMoveLeft = vi.fn();
    const onSelect = vi.fn();
    render(
      <BlockThumbnail
        block={block}
        index={1}
        isCurrent={false}
        onSelect={onSelect}
        onMoveLeft={onMoveLeft}
      />,
    );
    fireEvent.contextMenu(screen.getByRole("button"));
    fireEvent.click(screen.getByText("Move left"));
    expect(onMoveLeft).toHaveBeenCalledWith("b1");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("calls onMoveRight with the block id, without selecting the block", () => {
    const onMoveRight = vi.fn();
    const onSelect = vi.fn();
    render(
      <BlockThumbnail
        block={block}
        index={0}
        isCurrent={false}
        onSelect={onSelect}
        onMoveRight={onMoveRight}
      />,
    );
    fireEvent.contextMenu(screen.getByRole("button"));
    fireEvent.click(screen.getByText("Move right"));
    expect(onMoveRight).toHaveBeenCalledWith("b1");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("calls onDelete with the block id, without selecting the block", () => {
    const onDelete = vi.fn();
    const onSelect = vi.fn();
    render(
      <BlockThumbnail
        block={block}
        index={0}
        isCurrent={false}
        onSelect={onSelect}
        onDelete={onDelete}
      />,
    );
    fireEvent.contextMenu(screen.getByRole("button"));
    fireEvent.click(screen.getByText("Delete"));
    expect(onDelete).toHaveBeenCalledWith("b1");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("disables Move left on the first block", () => {
    const onMoveLeft = vi.fn();
    render(
      <BlockThumbnail
        block={block}
        index={0}
        isCurrent={false}
        onSelect={vi.fn()}
        onMoveLeft={onMoveLeft}
      />,
    );
    fireEvent.contextMenu(screen.getByRole("button"));
    const item = screen.getByText("Move left").closest('[role="menuitem"]');
    expect(item?.getAttribute("data-disabled")).not.toBeNull();
    fireEvent.click(screen.getByText("Move left"));
    expect(onMoveLeft).not.toHaveBeenCalled();
  });

  it("disables Move right on the last block", () => {
    const onMoveRight = vi.fn();
    render(
      <BlockThumbnail
        block={block}
        index={2}
        isLast
        isCurrent={false}
        onSelect={vi.fn()}
        onMoveRight={onMoveRight}
      />,
    );
    fireEvent.contextMenu(screen.getByRole("button"));
    const item = screen.getByText("Move right").closest('[role="menuitem"]');
    expect(item?.getAttribute("data-disabled")).not.toBeNull();
    fireEvent.click(screen.getByText("Move right"));
    expect(onMoveRight).not.toHaveBeenCalled();
  });

  it("does not disable Move right when the block is not last", () => {
    render(
      <BlockThumbnail block={block} index={0} isCurrent={false} onSelect={vi.fn()} onMoveRight={vi.fn()} />,
    );
    fireEvent.contextMenu(screen.getByRole("button"));
    const item = screen.getByText("Move right").closest('[role="menuitem"]');
    expect(item?.getAttribute("data-disabled")).toBeNull();
  });

  it("puts a separator before Delete", () => {
    render(<BlockThumbnail block={block} index={0} isCurrent={false} onSelect={vi.fn()} onDelete={vi.fn()} />);
    fireEvent.contextMenu(screen.getByRole("button"));
    expect(screen.getByRole("separator")).toBeTruthy();
  });
});

describe("BlockThumbnail accessibility", () => {
  it("carries the failure into the accessible name, not a title-only pip", () => {
    // A bare `title` on a span is announced inconsistently, and this was the only
    // place the failure existed, so a screen-reader user could not tell a failed
    // block from a healthy one (WCAG 1.1.1, 4.1.2).
    render(
      <BlockThumbnail
        block={block}
        index={0}
        stats={stats}
        isCurrent={false}
        failedHandles={["b"]}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByRole("button").getAttribute("aria-label")).toMatch(
      /1 of this block's queries failed to load\./,
    );
  });

  it("hides the decorative pip from assistive tech", () => {
    const { container } = render(
      <BlockThumbnail
        block={block}
        index={0}
        stats={stats}
        isCurrent={false}
        failedHandles={["b"]}
        onSelect={vi.fn()}
      />,
    );
    expect(container.querySelector("span[title]")).toBeNull();
    expect(screen.getByRole("button").querySelectorAll('[aria-hidden="true"]').length).toBeGreaterThan(0);
  });

  it("says nothing about failures when there are none", () => {
    render(
      <BlockThumbnail block={block} index={0} stats={stats} isCurrent={false} onSelect={vi.fn()} />,
    );
    expect(screen.getByRole("button").getAttribute("aria-label")).not.toMatch(/failed/);
  });
});
