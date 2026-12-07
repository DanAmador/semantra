// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SceneChromeZones } from "./SceneChromeZones";
import { useSceneFit } from "./sceneFit";

const Probe = () => {
  const fit = useSceneFit();
  return <output data-chips={String(fit.stepTitle)} data-wide={String(fit.labels)} />;
};

describe("SceneChromeZones top row in the docked layout (spec §8, R22)", () => {
  // Other chrome observes too (the obstructions publisher); a resize tells every observer.
  let observers: (() => void)[] = [];
  let width = 552;

  beforeEach(() => {
    observers = [];
    width = 552;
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
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const drawn = this.getAttribute("data-w");
      return { width: drawn ? Number(drawn) : width, height: 40 } as DOMRect;
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const topRow = (container: HTMLElement) => container.querySelector('[data-scene-row="top"]') as HTMLElement;
  const zone = (container: HTMLElement, id: string) => container.querySelector(`[data-scene-zone="${id}"]`) as HTMLElement;

  it("writes the Scene's height on the zones root, for the chrome's height caps (scene-ux R1)", () => {
    const { container } = render(<SceneChromeZones chrome={{}} />);
    const root = container.querySelector("[data-scene-zones]") as HTMLElement;
    // The mocked box is 40 px tall.
    expect(root.style.getPropertyValue("--scene-h")).toBe("40px");
  });

  it("measures the top row, hands the chrome what fits, and follows the Scene as it is resized", () => {
    const { container } = render(<SceneChromeZones chrome={{ "brand-card": <Probe />, toolbar: <Probe /> }} />);
    const probes = () => [...container.querySelectorAll("output")];
    expect(probes().map((p) => p.dataset.chips)).toEqual(["false", "false"]);

    width = 1400;
    act(() => observers.forEach((notify) => notify()));
    expect(probes().map((p) => p.dataset.wide)).toEqual(["true", "true"]);
    expect(probes().map((p) => p.dataset.chips)).toEqual(["true", "true"]);
  });

  // jsdom lays nothing out, so these pin the class contract (the corner rule, spec R1); the controller
  // checks the layout live with `elementFromPoint` at the owner's widths (spec §13).
  it("never wraps the top row and keeps the strip shrinking beside a toolbar that does not", () => {
    for (const rem of [13, 100]) {
      width = rem * 16;
      const { container } = render(<SceneChromeZones chrome={{ "brand-card": <div />, toolbar: <div /> }} />);
      const row = topRow(container);
      expect(row.classList.contains("flex-nowrap")).toBe(true);
      expect(row.classList.contains("flex-wrap")).toBe(false);
      expect(zone(container, "top-left").classList.contains("min-w-0")).toBe(true);
      expect(zone(container, "top-left").classList.contains("shrink")).toBe(true);
      expect(zone(container, "top-right").classList.contains("shrink-0")).toBe(true);
      expect(zone(container, "top-right").classList.contains("ml-auto")).toBe(true);
      cleanup();
    }
  });

  it("holds the bottom row as one grid of two columns, the zones in order, at every width", () => {
    for (const rem of [13, 100]) {
      width = rem * 16;
      const { container } = render(
        <SceneChromeZones chrome={{ "kind-legend": <div />, simulation: <div /> }} />,
      );
      const row = container.querySelector('[data-scene-row="bottom"]') as HTMLElement;
      expect(row.classList.contains("grid-cols-[minmax(0,auto)_minmax(0,auto)]")).toBe(true);
      expect([...row.children].map((child) => child.getAttribute("data-scene-zone"))).toEqual(["bottom-left", "bottom-right"]);
      expect(zone(container, "bottom-left").classList.contains("justify-self-start")).toBe(true);
      expect(zone(container, "bottom-right").classList.contains("justify-self-end")).toBe(true);
      expect([...row.classList].some((name) => name.startsWith("grid-cols-1") || name.startsWith("md:") || name.startsWith("xl:"))).toBe(false);
      cleanup();
    }
  });
});
