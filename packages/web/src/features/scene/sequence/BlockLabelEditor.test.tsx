// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BlockLabelEditor } from "./BlockLabelEditor";

afterEach(cleanup);

const setup = () => {
  const onCommit = vi.fn();
  const onCancel = vi.fn();
  render(
    <BlockLabelEditor
      initialValue="Seed"
      onCommit={onCommit}
      onCancel={onCancel}
      ariaLabel="Rename block"
    />,
  );
  return { onCommit, onCancel, input: screen.getByRole("textbox") as HTMLInputElement };
};

describe("BlockLabelEditor", () => {
  it("mounts focused with the text selected so typing replaces", () => {
    const { input } = setup();
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe("Seed".length);
  });

  it("commits on Enter", () => {
    const { onCommit, onCancel, input } = setup();
    fireEvent.change(input, { target: { value: "Grow" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCommit).toHaveBeenCalledWith("Grow");
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("cancels on Escape without committing the typed value", () => {
    const { onCommit, onCancel, input } = setup();
    fireEvent.change(input, { target: { value: "Discarded" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onCancel).toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("commits on blur, so clicking away keeps the edit", () => {
    const { onCommit, input } = setup();
    fireEvent.change(input, { target: { value: "Kept" } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledWith("Kept");
  });

  it("does not commit again on the blur that follows Escape", () => {
    // Escape moves focus away, which fires blur. Without a guard the cancelled
    // value would be committed immediately after being discarded.
    const { onCommit, input } = setup();
    fireEvent.change(input, { target: { value: "Discarded" } });
    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.blur(input);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("stops keystrokes reaching scene hotkeys", () => {
    // The scene binds bare letter keys (T for labels, etc). Without stopPropagation
    // typing a title would fire them.
    // The shared setup() helper renders the first (unwrapped) editor, so the
    // wrapped one below is the SECOND textbox in the document: index [1].
    setup();
    const onKeyDown = vi.fn();
    const { unmount } = render(
      <div onKeyDown={onKeyDown}>
        <BlockLabelEditor
          initialValue=""
          onCommit={vi.fn()}
          onCancel={vi.fn()}
          ariaLabel="Rename block"
        />
      </div>,
    );
    fireEvent.keyDown(screen.getAllByRole("textbox")[1]!, { key: "t" });
    expect(onKeyDown).not.toHaveBeenCalled();
    unmount();
  });
});
