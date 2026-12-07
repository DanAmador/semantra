import { describe, expect, it } from "vitest";

import { keepInViewport, TOUR_VIEWPORT_GUTTER_PX, tourStepPlacement } from "./tourPlacement";

import type { TourAnchorKey } from "@/entities/query/model/querySequence";

const ANCHORS: TourAnchorKey[] = [
  "canvas",
  "command-palette",
  "scene-queries-panel",
  "filmstrip",
  "filters",
  "group-control",
  "layout-presets",
  "blueprint-toggle",
  "datasets",
  "share",
  "inspector-panel",
  "datasets-panel",
];

// The tooltip's real footprint: `w-[22rem]` in TourTooltip, and the height the
// live 1440x900 repro measured for beat 1.
const TOOLTIP = { width: 352, height: 190 };

type ClampState = Parameters<ReturnType<typeof keepInViewport>["fn"]>[0];

/** Run the clamp exactly as Floating UI would, as the last middleware. */
const clamp = (
  x: number,
  y: number,
  viewport: { width: number; height: number; x?: number; y?: number },
  floating = TOOLTIP,
  strategy: "absolute" | "fixed" = "absolute",
) => {
  const middleware = keepInViewport(TOUR_VIEWPORT_GUTTER_PX, () => ({
    x: viewport.x ?? 0,
    y: viewport.y ?? 0,
    width: viewport.width,
    height: viewport.height,
  }));
  return middleware.fn({
    x,
    y,
    strategy,
    rects: { floating: { x: 0, y: 0, ...floating }, reference: { x: 0, y: 0, width: 0, height: 0 } },
  } as unknown as ClampState) as { x: number; y: number };
};

describe("keepInViewport", () => {
  // The live repro (2026-09-27, headless Chrome 1440x900, fresh visitor): beat 1
  // anchors to the canvas, which starts at x=240 behind the sidebar. Joyride
  // placed the tooltip LEFT of it at x=-148, so Skip sat at x=-131 and the
  // visitor could not leave the tour at step 1.
  it("pulls a tooltip hanging off the LEFT edge back inside, at every supported width", () => {
    for (const width of [1024, 1280, 1440]) {
      const { x } = clamp(-148, 375, { width, height: 900 });
      expect(x).toBe(TOUR_VIEWPORT_GUTTER_PX);
      expect(x + TOOLTIP.width).toBeLessThanOrEqual(width);
    }
  });

  it("pulls a tooltip hanging off the right and bottom edges back inside", () => {
    const { x, y } = clamp(1300, 850, { width: 1280, height: 900 });
    expect(x + TOOLTIP.width).toBe(1280 - TOUR_VIEWPORT_GUTTER_PX);
    expect(y + TOOLTIP.height).toBe(900 - TOUR_VIEWPORT_GUTTER_PX);
  });

  it("pulls a tooltip hanging off the top edge back inside", () => {
    expect(clamp(400, -80, { width: 1024, height: 768 }).y).toBe(TOUR_VIEWPORT_GUTTER_PX);
  });

  it("leaves a tooltip that already fits exactly where Joyride put it", () => {
    expect(clamp(500, 300, { width: 1440, height: 900 })).toEqual({ x: 500, y: 300 });
  });

  // Too big to fit at all: pin the top-left corner, because Skip sits at the
  // left of the footer and the title at the top. Something must stay reachable.
  it("pins an oversized tooltip to the top-left gutter so Skip stays on screen", () => {
    const { x, y } = clamp(-50, -50, { width: 300, height: 150 });
    expect(x).toBe(TOUR_VIEWPORT_GUTTER_PX);
    expect(y).toBe(TOUR_VIEWPORT_GUTTER_PX);
  });

  // `absolute` strategy positions in document coordinates, so a scrolled page
  // moves the visible window. The clamp must follow it, not the document origin.
  it("clamps against the scrolled viewport, not the document origin", () => {
    const { x } = clamp(-10, 400, { width: 1024, height: 900, x: 200 });
    expect(x).toBe(200 + TOUR_VIEWPORT_GUTTER_PX);
  });

  // Review M8. Joyride switches to the `fixed` strategy when the target has a
  // fixed ancestor, and fixed coordinates are VIEWPORT coordinates: adding the
  // page scroll would push the tooltip off by exactly the scroll distance.
  it("ignores the page scroll under the fixed strategy, whose coordinates are the viewport's", () => {
    const { x } = clamp(-10, 400, { width: 1024, height: 900, x: 200 }, TOOLTIP, "fixed");
    expect(x).toBe(TOUR_VIEWPORT_GUTTER_PX);
  });
});

describe("tourStepPlacement", () => {
  it("centers a beat with no anchor", () => {
    expect(tourStepPlacement(undefined).placement).toBe("center");
  });

  // Every anchored beat carries BOTH guards. `shift` with crossAxis is Floating
  // UI's own fix and keeps the arrow honest; `keepInViewport` runs last as the
  // guarantee this suite can actually measure.
  it("gives every anchored beat a two-axis shift and the viewport clamp", () => {
    for (const anchor of ANCHORS) {
      const { floatingOptions } = tourStepPlacement(anchor);
      expect(floatingOptions?.shiftOptions).toMatchObject({
        crossAxis: true,
        padding: TOUR_VIEWPORT_GUTTER_PX,
      });
      const names = (floatingOptions?.middleware ?? []).map((m) => m?.name);
      expect(names).toContain("keepInViewport");
    }
  });

  // The canvas fills everything right of the sidebar, so no side of it has room
  // for a tooltip. `auto` picked left (the least-bad side) and walked off-screen.
  // A fixed side plus the clamp lands it predictably inside, over the left of the
  // canvas where the Scene Queries panel's empty lower half is, not over the graph.
  it("pins the full-bleed canvas beat to a fixed side with no flip and no arrow", () => {
    const { placement, floatingOptions } = tourStepPlacement("canvas");
    expect(placement).toBe("left");
    expect(floatingOptions?.flipOptions).toBe(false);
    // An arrow pointing at a target that fills the screen points at nothing.
    expect(floatingOptions?.hideArrow).toBe(true);
  });

  it("puts the Group beat beside its button, clear of the menu that drops below it", () => {
    expect(tourStepPlacement("group-control").placement).toBe("left");
    expect(tourStepPlacement("share").placement).toBe("auto");
  });

  // What the visitor opens from these lands outside the spotlight: under the overlay it
  // would be dimmed, and its clicks would hit the overlay.
  // Beat 5 asks the visitor to click a dot in the Scene while the Inspector is the spotlight, so the
  // overlay over the Scene must not exist: it would eat the very click the gate waits for.
  it("drops the overlay on beats whose control opens something outside itself", () => {
    for (const anchor of ["filters", "group-control", "blueprint-toggle", "command-palette", "share", "datasets", "inspector-panel", "datasets-panel"] as const) {
      expect(tourStepPlacement(anchor).hideOverlay).toBe(true);
    }
    for (const anchor of ["canvas", "filmstrip", "layout-presets", "scene-queries-panel"] as const) {
      expect(tourStepPlacement(anchor).hideOverlay).toBeUndefined();
    }
  });
});
