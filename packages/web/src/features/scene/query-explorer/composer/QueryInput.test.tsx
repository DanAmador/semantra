// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { QueryInput, type QueryInputProps } from "./QueryInput";

afterEach(cleanup);

const stateWith = (value: string): QueryInputProps["state"] => ({
  best: undefined,
  textareaRef: createRef<HTMLTextAreaElement>(),
  segments: [],
  focused: false,
  value,
  renderTree: [],
  onChange: vi.fn(),
  syncCaret: vi.fn(),
  setFocused: vi.fn(),
  runnable: true,
  run: vi.fn(),
  slots: { hasAction: true } as QueryInputProps["state"]["slots"],
  hasSetAlgebra: false,
});

// Ticket semantra/scene-ux/100: the one-line field is 20px high (078) and the Run and Ask pills 20px; on a phone
// the row around them is 40px high and each pill has a 40px hit area. The field's own text metrics do not move.
describe("QueryInput on a phone (ticket semantra/scene-ux/100)", () => {
  it("gives the Run and Ask pills a 40px hit area, spelled in px", () => {
    render(<QueryInput state={stateWith("kind:Person")} onKeyDown={vi.fn()} onAsk={vi.fn()} />);
    for (const pill of [screen.getByRole("button", { name: "Ask in plain words" }), screen.getByRole("button", { name: /run/ })]) {
      expect(pill.className).toContain("max-sm:before:h-[40px]");
      expect(pill.className).toContain("max-sm:before:w-[40px]");
      expect(pill.className).not.toContain("before:h-10");
    }
  });

  it("makes the row 40px high and focuses the field from a tap on the row's padding", () => {
    const state = stateWith("");
    render(<QueryInput state={state} onKeyDown={vi.fn()} />);
    const field = screen.getByRole("textbox", { name: "Query composer" }) as HTMLTextAreaElement;
    const row = field.parentElement!.parentElement!;
    expect(row.className).toContain("max-sm:min-h-[40px]");
    expect(row.className).toContain("max-sm:py-[10px]");
    expect(row.className).toContain("py-2");
    expect(document.activeElement).not.toBe(field);
    fireEvent.click(row);
    expect(document.activeElement).toBe(field);
  });

  it("leaves the field's own metrics alone: no padding or height class on it", () => {
    render(<QueryInput state={stateWith("")} onKeyDown={vi.fn()} />);
    const { className } = screen.getByRole("textbox", { name: "Query composer" });
    expect(className).toContain("p-0");
    expect(className).not.toMatch(/max-sm:/);
  });
});
