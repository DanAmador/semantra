// @vitest-environment jsdom
// The hover pickers turn the cursor's client point into a canvas pixel. The Scene's canvas lives in
// a dock Panel whose host is adopted, never remounted, so a Panel opening beside it, a sash drag,
// Thin's side group folding, or a host page (Obsidian) moving its pane all move the canvas with no
// window resize. These tests move the canvas the way the dock does and check the pick follows it.
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

interface FakeSize {
  width: number;
  height: number;
  left: number;
  top: number;
}

const fake = vi.hoisted(() => ({ state: null as unknown }));

vi.mock("@react-three/fiber", () => ({
  useThree: (select: (state: unknown) => unknown) => select(fake.state),
}));

const { useCanvasPointerTracker, useGpuPixelReader } = await import("./hoverPickingKit");

/** A canvas whose on-screen box the test sets, as the dock would by moving the Scene's host. */
const fakeCanvas = (box: { left: number; top: number; width: number; height: number }) => {
  const canvas = document.createElement("canvas");
  document.body.appendChild(canvas);
  const measure = vi.fn(() => new DOMRect(box.left, box.top, box.width, box.height));
  canvas.getBoundingClientRect = measure;
  return { canvas, box, measure };
};

/** A pointer event on the canvas, with the offset the browser gives it (jsdom has no layout). */
const pointerAt = (
  canvas: HTMLCanvasElement,
  type: string,
  box: { left: number; top: number },
  clientX: number,
  clientY: number,
) => {
  const event = new MouseEvent(type, { clientX, clientY, bubbles: true });
  Object.defineProperty(event, "pointerType", { value: "mouse" });
  Object.defineProperty(event, "offsetX", { value: clientX - box.left });
  Object.defineProperty(event, "offsetY", { value: clientY - box.top });
  act(() => {
    canvas.dispatchEvent(event);
  });
};

const setState = (canvas: HTMLCanvasElement, size: FakeSize, gl: Record<string, unknown> = {}) => {
  fake.state = { gl: { domElement: canvas, ...gl }, size, camera: {} };
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("useCanvasPointerTracker", () => {
  it("follows the canvas when the dock moves it without a window resize", () => {
    const { canvas, box } = fakeCanvas({ left: 0, top: 40, width: 1200, height: 800 });
    setState(canvas, { width: 1200, height: 800, left: 0, top: 40 });
    const { result } = renderHook(() => useCanvasPointerTracker());

    // A Panel opens on the left: the Scene's host is adopted further right and lower.
    box.left = 320;
    box.top = 88;
    pointerAt(canvas, "pointermove", box, 400, 188);

    const origin = result.current.originRef.current;
    expect(result.current.mousePosRef.current.x - origin.left).toBe(80);
    expect(result.current.mousePosRef.current.y - origin.top).toBe(100);
  });

  it("takes a press's point from the press, so a pick asked by a right press lands on it", () => {
    const { canvas, box } = fakeCanvas({ left: 0, top: 0, width: 1200, height: 800 });
    setState(canvas, { width: 1200, height: 800, left: 0, top: 0 });
    const { result } = renderHook(() => useCanvasPointerTracker());

    // An Obsidian sidebar folds while the pointer rests: the pane moves, then the press comes.
    box.left = 260;
    pointerAt(canvas, "pointerdown", box, 300, 50);

    expect(300 - result.current.originRef.current.left).toBe(40);
  });

  it("follows R3F's measure of the canvas when the canvas resizes or the page scrolls under a still pointer", () => {
    const { canvas } = fakeCanvas({ left: 0, top: 0, width: 1200, height: 800 });
    setState(canvas, { width: 1200, height: 800, left: 0, top: 0 });
    const { result, rerender } = renderHook(() => useCanvasPointerTracker());

    // A sash drag shrinks the Scene and moves it; R3F measures it (ResizeObserver, scroll).
    setState(canvas, { width: 900, height: 800, left: 300, top: 0 });
    rerender();
    expect(result.current.originRef.current.left).toBe(300);

    // The host page scrolls the Scene up by 120 px.
    setState(canvas, { width: 900, height: 800, left: 300, top: -120 });
    rerender();
    expect(result.current.originRef.current.top).toBe(-120);
  });

  it("does not measure the canvas on a pointer move", () => {
    const { canvas, box, measure } = fakeCanvas({ left: 10, top: 20, width: 1200, height: 800 });
    setState(canvas, { width: 1200, height: 800, left: 10, top: 20 });
    renderHook(() => useCanvasPointerTracker());
    measure.mockClear();

    for (let x = 100; x < 110; x += 1) pointerAt(canvas, "pointermove", box, x, 200);

    expect(measure).not.toHaveBeenCalled();
  });
});

describe("useGpuPixelReader", () => {
  const readerFor = (size: FakeSize) => {
    const { canvas } = fakeCanvas(size);
    const reads: Array<[number, number]> = [];
    setState(canvas, size, {
      getRenderTarget: () => null,
      setRenderTarget: () => {},
      render: () => {},
      autoClear: true,
      readRenderTargetPixels: (_target: unknown, x: number, y: number) => {
        reads.push([x, y]);
      },
    });
    const { result } = renderHook(() => useGpuPixelReader({} as never));
    return { readAt: result.current.readAt, reads };
  };

  it("reads the id pixel under the cursor, bottom-origin, at the canvas's offset", () => {
    const { readAt, reads } = readerFor({ width: 900, height: 600, left: 300, top: 50 });

    expect(readAt(310, 60, { left: 300, top: 50 })).not.toBeNull();
    expect(reads).toEqual([[10, 589]]);
  });

  it("answers null off the canvas", () => {
    const { readAt, reads } = readerFor({ width: 900, height: 600, left: 300, top: 50 });

    expect(readAt(299, 60, { left: 300, top: 50 })).toBeNull();
    expect(readAt(1200, 60, { left: 300, top: 50 })).toBeNull();
    expect(reads).toEqual([]);
  });
});
