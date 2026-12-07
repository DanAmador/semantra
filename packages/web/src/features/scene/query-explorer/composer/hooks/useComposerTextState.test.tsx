// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useComposerTextState } from "./useComposerTextState";

interface Observed {
  callback: ResizeObserverCallback;
  target: Element | null;
}
const observers: Observed[] = [];

const Harness = () => {
  const state = useComposerTextState();
  return (
    <textarea
      aria-label="field"
      data-testid="field"
      ref={state.textareaRef}
      value={state.value}
      onChange={state.onChange}
      style={{ lineHeight: "24px" }}
    />
  );
};

let content = 0;

beforeEach(() => {
  observers.length = 0;
  content = 0;
  // jsdom has no layout: stand in for the browser's scrollHeight.
  vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockImplementation(() => content);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      entry: Observed;
      constructor(callback: ResizeObserverCallback) {
        this.entry = { callback, target: null };
        observers.push(this.entry);
      }
      observe(target: Element) {
        this.entry.target = target;
      }
      disconnect() {
        this.entry.target = null;
      }
      unobserve() {}
    }
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useComposerTextState height", () => {
  it("keeps an empty field at least one line high when its tile has no size yet (ticket 078)", () => {
    const { getByTestId } = render(<Harness />);
    expect(getByTestId("field").style.height).toBe("24px");
  });

  it("measures again when the field's box changes, not only when the value does", () => {
    const { getByTestId } = render(<Harness />);
    const field = getByTestId("field");
    expect(field.style.height).toBe("24px");

    // The tile gains its size and the text rewraps to two lines: no value change, only a resize.
    content = 48;
    const watching = observers.find((o) => o.target === field);
    expect(watching).toBeDefined();
    act(() => watching!.callback([], watching as unknown as ResizeObserver));
    expect(field.style.height).toBe("48px");
  });
});
