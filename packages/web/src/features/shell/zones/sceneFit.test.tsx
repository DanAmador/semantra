// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FIT_FROM_REM, FULL_FIT, fitForSize, fitForWidth, useMeasuredSceneFit } from "./sceneFit";

describe("fitForWidth", () => {
  it("shows everything in a wide Scene and nothing optional in one under the first step", () => {
    expect(fitForWidth(100)).toEqual(FULL_FIT);
    expect(fitForWidth(11.75)).toEqual({
      splitGroup: false,
      undoOnBar: false,
      orderOnBar: false,
      shareOnBar: false,
      name: false,
      stepTitle: false,
      shareWord: false,
      labels: false,
      paletteOnBar: false,
      chipInDock: false,
      hint: false,
      cornerPreset: false,
      short: false,
    });
  });

  // Ticket 073 put the command palette's button on the toolbar from 20 and Undo on a step of its own (25,
  // under a phone's 27.35); Order by took 27.5. Ticket quiet-scene/132 cut the bar to the palette's button,
  // Group, Order by, View and Share and the strip to the Workspace menu, so the steps of the parts that left
  // are gone and `labels` came down from 92.5 to 80. The keys are in the spec table's order.
  it("is the spec's table, to the number and in its order (R2)", () => {
    expect(Object.entries(FIT_FROM_REM)).toEqual([
      ["splitGroup", 18],
      ["paletteOnBar", 20],
      ["undoOnBar", 25],
      ["orderOnBar", 27.5],
      ["shareOnBar", 33],
      ["name", 36.5],
      ["stepTitle", 37],
      ["shareWord", 48.5],
      ["labels", 80],
      ["chipInDock", 48],
      ["hint", 48],
      ["cornerPreset", 20],
    ]);
  });

  // Ticket 073 fix round 1: phones have a 13 px root (`index.css`, 480 px and under), so a 375 px phone's
  // top row (355.5 px) is 27.35 rem and a 390 px iPhone's 28.5. Both keep the palette's button and Undo
  // (a phone has no Cmd-Z); Share is a row of the ⋯ there. Order by (27.5) is on the 390 px
  // phone's bar and a row of the ⋯ on the 375 px one.
  it("keeps the palette's button and Undo on a 375 px and a 390 px phone", () => {
    for (const rem of [355.5 / 13, 370.5 / 13]) {
      expect(fitForWidth(rem), `at ${rem} rem`).toMatchObject({
        paletteOnBar: true,
        undoOnBar: true,
        shareOnBar: false,
        name: false,
      });
    }
    expect(fitForWidth(355.5 / 13).orderOnBar).toBe(false);
    expect(fitForWidth(370.5 / 13).orderOnBar).toBe(true);
  });

  // A 1024 px window with Panels docked leaves the top row about 37.4 rem: Share, the palette's button and
  // Order by on the bar, the name on the strip.
  it("keeps a 1024 px docked Scene's top row with the palette's button, Order by, Share and the name", () => {
    expect(fitForWidth(37.4)).toMatchObject({
      paletteOnBar: true,
      undoOnBar: true,
      orderOnBar: true,
      shareOnBar: true,
      name: true,
      stepTitle: true,
      shareWord: false,
    });
  });

  // Every flag in the table turns on at exactly its width: one step under it is off, the step itself on.
  for (const [flag, from] of Object.entries(FIT_FROM_REM)) {
    it(`turns ${flag} on at ${from} rem and not under it`, () => {
      const key = flag as keyof typeof FIT_FROM_REM;
      expect(fitForWidth(from - 0.1)[key]).toBe(false);
      expect(fitForWidth(from)[key]).toBe(true);
    });
  }

  it("has no bottom flag: the bottom row is one row of two columns at every width (R1)", () => {
    expect("bottom" in fitForWidth(13)).toBe(false);
    expect("bottom" in FULL_FIT).toBe(false);
  });

  it("folds the step title before the name's room runs out, and the words last to come", () => {
    // About 584 px of Scene (36.5 rem): the name, but not the step title, Share's word or the labels.
    const mid = fitForWidth(36.5);
    expect(mid).toMatchObject({ name: true, stepTitle: false, shareWord: false, labels: false });
    expect(FIT_FROM_REM.stepTitle).toBeGreaterThan(FIT_FROM_REM.name);
    expect(FIT_FROM_REM.shareWord).toBeGreaterThan(FIT_FROM_REM.stepTitle);
    expect(FIT_FROM_REM.labels).toBeGreaterThan(FIT_FROM_REM.shareWord);
  });
});

describe("fitForSize (scene-ux §2.1)", () => {
  it("folds the name and the docked chip in that order", () => {
    // A 21.9 rem top row (a 374 px Scene at a 16 px root, such as a narrow desktop pane; a phone has a 13 px
    // root, see above) keeps the palette's button; Share is in the overflow there.
    expect(fitForSize(21.9, 50)).toMatchObject({ paletteOnBar: true, shareOnBar: false, name: false });
    expect(fitForSize(47.9, 50)).toMatchObject({ chipInDock: false, hint: false });
    expect(fitForSize(48, 50)).toMatchObject({ chipInDock: true, hint: true });
    expect(FIT_FROM_REM.paletteOnBar).toBeLessThan(FIT_FROM_REM.shareOnBar);
    expect(FIT_FROM_REM.shareOnBar).toBeLessThan(FIT_FROM_REM.name);
  });

  it("calls a Scene under 32 rem tall short, and drops the gesture hint there", () => {
    expect(fitForSize(100, 31.9)).toMatchObject({ short: true, hint: false, labels: true });
    expect(fitForSize(100, 32)).toMatchObject({ short: false, hint: true });
    expect(fitForSize(100, Number.POSITIVE_INFINITY)).toEqual(FULL_FIT);
  });
});

describe("useMeasuredSceneFit with the Scene's height (scene-ux R1)", () => {
  let observers: (() => void)[] = [];
  let height = 600;

  const Probe = () => {
    const ref = useRef<HTMLDivElement>(null);
    const box = useRef<HTMLDivElement>(null);
    const fit = useMeasuredSceneFit(ref, true, box);
    return (
      <div ref={box} data-box="">
        <div ref={ref} data-short={String(fit.short)} data-hint={String(fit.hint)} />
      </div>
    );
  };

  beforeEach(() => {
    observers = [];
    height = 600;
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
      return (this.hasAttribute("data-box") ? { width: 1000, height } : { width: 1000, height: 40 }) as DOMRect;
    });
    document.documentElement.style.fontSize = "16px";
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.documentElement.style.fontSize = "";
  });

  const parts = (container: HTMLElement) => {
    const box = container.firstElementChild as HTMLElement;
    return { box, probe: box.firstElementChild as HTMLElement };
  };

  it("writes the Scene's height as --scene-h and calls it short under 32 rem", () => {
    const { container } = render(<Probe />);
    const { box, probe } = parts(container);
    expect(box.style.getPropertyValue("--scene-h")).toBe("600px");
    expect(probe.dataset.short).toBe("false");
    expect(probe.dataset.hint).toBe("true");

    height = 480; // 30 rem
    act(() => observers.forEach((notify) => notify()));
    expect(box.style.getPropertyValue("--scene-h")).toBe("480px");
    expect(probe.dataset.short).toBe("true");
    expect(probe.dataset.hint).toBe("false");
  });

  it("takes an unmeasured height (0, a hidden pane) as no limit", () => {
    height = 0;
    const { container } = render(<Probe />);
    const { box, probe } = parts(container);
    expect(box.style.getPropertyValue("--scene-h")).toBe("");
    expect(probe.dataset.short).toBe("false");
  });
});

describe("useMeasuredSceneFit", () => {
  let observed: (() => void) | null = null;
  let width = 800;

  const Probe = ({ enabled = true }: { enabled?: boolean }) => {
    const ref = useRef<HTMLDivElement>(null);
    const fit = useMeasuredSceneFit(ref, enabled);
    return <div ref={ref} data-title={String(fit.stepTitle)} data-wide={String(fit.labels)} data-name={String(fit.name)} data-core={String(fit.shareOnBar)} />;
  };

  beforeEach(() => {
    observed = null;
    width = 800;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          observed = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () => ({ width, height: 40 }) as DOMRect,
    );
    document.documentElement.style.fontSize = "16px";
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.documentElement.style.fontSize = "";
  });

  it("measures before paint and follows the width, in rem of the root font", () => {
    const { container } = render(<Probe />);
    const probe = container.firstElementChild as HTMLElement;
    // 800 px = 50 rem: the step title yes, the labels (80 rem) no.
    expect(probe.dataset.title).toBe("true");
    expect(probe.dataset.wide).toBe("false");

    width = 192; // 12 rem: the Thin Layout's Scene less its padding
    act(() => observed?.());
    expect(probe.dataset.title).toBe("false");
    expect(probe.dataset.name).toBe("false");

    width = 1400; // 87.5 rem
    act(() => observed?.());
    expect(probe.dataset.wide).toBe("true");
  });

  it("scales with the root font, as the phone's 13 px root does", () => {
    document.documentElement.style.fontSize = "13px";
    width = 429; // 33 rem at 13 px
    const { container } = render(<Probe />);
    // 33 rem is under the name's 36.5 and at Share's 33.
    expect((container.firstElementChild as HTMLElement).dataset.name).toBe("false");
    expect((container.firstElementChild as HTMLElement).dataset.core).toBe("true");
    expect((container.firstElementChild as HTMLElement).dataset.title).toBe("false");
  });

  it("shows everything when told not to measure, and without a ResizeObserver", () => {
    width = 100;
    const { container, rerender } = render(<Probe enabled={false} />);
    expect((container.firstElementChild as HTMLElement).dataset.wide).toBe("true");
    vi.stubGlobal("ResizeObserver", undefined);
    rerender(<Probe />);
    expect((container.firstElementChild as HTMLElement).dataset.wide).toBe("true");
  });
});
