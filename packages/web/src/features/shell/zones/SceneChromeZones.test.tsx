// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SceneChromeZones } from "./SceneChromeZones";

/**
 * The Scene's width, as `useMeasuredSceneFit` reads it from the top row, and a way to resize it. The
 * chrome follows the Scene, not the window (F5): at 1280 px with three Panels docked the Scene
 * is about 200 px.
 */
const sceneWidth = (initial: number) => {
  let width = initial;
  const observers: (() => void)[] = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        observers.push(callback);
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ width, height: 40 }) as DOMRect);
  return (next: number) =>
    act(() => {
      width = next;
      observers.forEach((notify) => notify());
    });
};

const WIDTHS_PX = [208, 900, 1400];

// #185: the layout corner keeps its own column. The two columns are one grid at every width (spec R1),
// so the corner is never moved out of its column; what gives is inside each bar. The query bar's middle
// column went with the bar (ticket 073). jsdom lays nothing out, so these pin the track contract.
describe("SceneChromeZones' bottom row (spec R1)", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const mount = () => {
    const { container } = render(
      <SceneChromeZones
        chrome={{
          "kind-legend": <button type="button">legend</button>,
          simulation: <button type="button">layout</button>,
        }}
      />,
    );
    const row = container.querySelector('[data-scene-row="bottom"]')!;
    return {
      row,
      zones: () => [...row.children].map((zone) => zone.getAttribute("data-scene-zone")),
      /** The order Tab reaches the row's controls in: document order. */
      tabOrder: () => [...row.querySelectorAll("button")].map((button) => button.textContent),
    };
  };
  /** The tracks the row's `grid-cols-[…]` class sets, or null. */
  const tracks = (row: Element) => {
    const token = [...row.classList].find((name) => name.startsWith("grid-cols-["));
    return token ? token.slice("grid-cols-[".length, -1).split("_") : null;
  };

  it("is two columns whatever the Scene's width, and reads legend, then layout corner", () => {
    for (const width of WIDTHS_PX) {
      sceneWidth(width);
      const { row, zones, tabOrder } = mount();
      expect(tracks(row)).toEqual(["minmax(0,auto)", "minmax(0,auto)"]);
      expect(row.classList.contains("justify-between")).toBe(true);
      expect(zones()).toEqual(["bottom-left", "bottom-right"]);
      expect(tabOrder()).toEqual(["legend", "layout"]);
      cleanup();
    }
  });

  it("keeps the same elements as the Scene is resized: no zone is made anew or moved", () => {
    const resize = sceneWidth(1400);
    const { row, tabOrder } = mount();
    const before = new Map([...row.children].map((zone) => [zone.getAttribute("data-scene-zone"), zone]));
    const layoutButton = row.querySelectorAll("button")[1];

    resize(208);
    expect(tabOrder()).toEqual(["legend", "layout"]);
    for (const zone of row.children) expect(before.get(zone.getAttribute("data-scene-zone"))).toBe(zone);
    expect(row.contains(layoutButton)).toBe(true);
  });
});

describe("SceneChromeZones' middle row (the docked layout)", () => {
  afterEach(cleanup);

  it("holds only the right-dock zone, in one cell", () => {
    const { container } = render(<SceneChromeZones chrome={{ inspector: <div /> }} />);
    const row = container.querySelector('[data-scene-zone="right-dock"]')!.parentElement!;
    expect([...row.children].map((zone) => zone.getAttribute("data-scene-zone"))).toEqual(["right-dock"]);
    expect(container.querySelector('[data-scene-zone="dock"]')).toBeNull();
  });
});
