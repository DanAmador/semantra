// @vitest-environment jsdom
// ColorField: a drag in the picker commits once, as it is let go; palette chips and Reset commit
// (or clear) at once; chips compare colours without regard to case.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ColorField } from "./ColorField";

import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

afterEach(() => cleanup());

const pause = (ms = 260) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const setUp = (props: Partial<Parameters<typeof ColorField>[0]> = {}) => {
  const onPick = vi.fn();
  const onReset = vi.fn();
  render(
    <ColorField
      variant="swatch"
      label="docs"
      color="#89a7cd"
      changed={false}
      commitDelayMs={150}
      onPick={onPick}
      onReset={onReset}
      {...props}
    />
  );
  fireEvent.click(screen.getByRole("button", { name: "Colour of docs" }));
  const picker = screen.getByRole("dialog", { name: "Colour of docs" });
  const area = picker.querySelector<HTMLElement>(".react-colorful__saturation .react-colorful__interactive")!;
  area.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
  return { onPick, onReset, picker, area, wrapper: within(picker).getByTestId("color-field-picker") };
};

const dragTo = (area: HTMLElement, points: number[]) => {
  points.forEach((x, index) => {
    if (index === 0) fireEvent.mouseDown(area, { clientX: x, clientY: 40, buttons: 1 });
    else fireEvent.mouseMove(document, { clientX: x, clientY: 40, buttons: 1 });
  });
};

describe("ColorField", () => {
  it("commits a drag once, on release, not at each pause along the way", async () => {
    const { onPick, area, wrapper } = setUp();
    fireEvent.pointerDown(wrapper);
    dragTo(area, [10, 30]);
    await pause();
    // The swatch follows the picker, but nothing is written yet.
    expect(onPick).not.toHaveBeenCalled();
    dragTo(area, [10, 30, 60]);
    await pause();
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.pointerUp(window);
    expect(onPick).toHaveBeenCalledTimes(1);
    // Nothing more once the debounce would have fired.
    await pause();
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  it("unmounting mid-drag writes the last colour, once", async () => {
    const { onPick, area, wrapper } = setUp();
    fireEvent.pointerDown(wrapper);
    dragTo(area, [10, 30, 60]);
    expect(onPick).not.toHaveBeenCalled();
    cleanup();
    expect(onPick).toHaveBeenCalledTimes(1);
    await pause();
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  it("a drag cancelled by the browser commits as well", () => {
    const { onPick, area, wrapper } = setUp();
    fireEvent.pointerDown(wrapper);
    dragTo(area, [10, 50]);
    fireEvent.pointerCancel(window);
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  it("a key press in the picker commits once it pauses", async () => {
    const { onPick, area } = setUp();
    fireEvent.keyDown(area, { key: "ArrowRight", keyCode: 39 });
    expect(onPick).not.toHaveBeenCalled();
    await pause();
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  it("with no delay each move of a drag is written as it happens", () => {
    const { onPick, area, wrapper } = setUp({ commitDelayMs: 0 });
    fireEvent.pointerDown(wrapper);
    dragTo(area, [10, 30, 60]);
    expect(onPick.mock.calls.length).toBeGreaterThan(1);
  });

  it("a palette chip commits at once and marks its colour whatever its case", () => {
    const { onPick, picker } = setUp({ color: "#89A7CD", swatches: ["#89A7CD", "#c9949f"] });
    expect(within(picker).getByRole("button", { name: "#89A7CD" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(picker).getByRole("button", { name: "#c9949f" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(within(picker).getByRole("button", { name: "#c9949f" }));
    expect(onPick).toHaveBeenCalledExactlyOnceWith("#c9949f");
  });

  it("Reset drops what waits to be written, then resets", async () => {
    const { onPick, onReset, picker, area, wrapper } = setUp({ changed: true });
    fireEvent.pointerDown(wrapper);
    dragTo(area, [10, 50]);
    fireEvent.click(within(picker).getByRole("button", { name: "Reset" }));
    expect(onReset).toHaveBeenCalledTimes(1);
    fireEvent.pointerUp(window);
    await pause();
    expect(onPick).not.toHaveBeenCalled();
  });
});
