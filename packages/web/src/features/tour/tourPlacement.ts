import type { FloatingOptions, Step } from "react-joyride";

import type { TourAnchorKey } from "@/entities/query/model/querySequence";

/** Minimum distance between a tour tooltip and any viewport edge. */
export const TOUR_VIEWPORT_GUTTER_PX = 16;

type TourMiddleware = NonNullable<FloatingOptions["middleware"]>[number];

interface ViewportRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The visible window in `absolute`-strategy coordinates. Joyride usually
 * positions the floater with `absolute`, whose coordinates are DOCUMENT
 * coordinates (the portal lives on `document.body`), so the visible window is
 * the viewport offset by the page scroll. Under `fixed` (Joyride's choice when
 * the target has a fixed ancestor) the middleware drops the offset.
 */
const liveViewport = (): ViewportRect => ({
  x: window.scrollX,
  y: window.scrollY,
  width: window.innerWidth,
  height: window.innerHeight,
});

/**
 * The last word on where a tour tooltip goes: whatever the earlier middleware
 * decided, the tooltip ends up fully inside the viewport, `gutter` px from every
 * edge.
 *
 * Why a middleware of our own on top of `shift({ crossAxis: true })`: Joyride
 * builds its own middleware list (offset, flip or autoPlacement, shift, arrow)
 * and only lets us APPEND. Appended last, this cannot be undone by anything
 * Joyride adds, and it is a pure function of numbers, so the guarantee is
 * something a test can measure rather than a configuration it can only read.
 *
 * Too big to fit: the top-left corner wins, because the title is at the top and
 * Skip is at the left of the footer. A tooltip the visitor cannot dismiss is the
 * failure this exists to prevent (the live repro had Skip at x=-131).
 */
export const keepInViewport = (
  gutter: number,
  viewport: () => ViewportRect = liveViewport,
) =>
  ({
    name: "keepInViewport",
    fn: ({ x, y, rects, strategy }) => {
      const scrolled = viewport();
      // `fixed` coordinates are already viewport coordinates: no scroll offset.
      const view = strategy === "fixed" ? { ...scrolled, x: 0, y: 0 } : scrolled;
      const clampAxis = (value: number, start: number, span: number, size: number) => {
        const min = start + gutter;
        const max = start + span - gutter - size;
        // `max < min` means it cannot fit: pin to the leading edge.
        return max < min ? min : Math.min(Math.max(value, min), max);
      };
      return {
        x: clampAxis(x, view.x, view.width, rects.floating.width),
        y: clampAxis(y, view.y, view.height, rects.floating.height),
      };
    },
  }) satisfies TourMiddleware;

/**
 * Anchors whose beat invites opening something that draws OUTSIDE the anchor: the Group key
 * menu, the command palette's pop-up, the Blueprint over the Scene, the Share dialog, the
 * Datasets drawer, the Filters card growing upward. The Inspector beat asks for a click on a dot in
 * the Scene while the Inspector is the spotlight, and the Datasets beat for a drop onto the Scene. Joyride's overlay covers everything but the
 * spotlight, so what the visitor opened would land dimmed under it, and its clicks would hit
 * the overlay instead. These beats point without dimming.
 */
const OPENS_OUTSIDE_ITSELF: ReadonlySet<TourAnchorKey> = new Set<TourAnchorKey>([
  "filters",
  "group-control",
  "blueprint-toggle",
  "command-palette",
  "share",
  "datasets",
  "inspector-panel",
  "datasets-panel",
]);

/** Shared by every anchored beat. */
const VIEWPORT_SAFE: Partial<FloatingOptions> = {
  shiftOptions: { crossAxis: true, padding: TOUR_VIEWPORT_GUTTER_PX },
  middleware: [keepInViewport(TOUR_VIEWPORT_GUTTER_PX)],
};

/**
 * Placement for one beat, by anchor. The ONE place tour positioning is decided.
 *
 * - No anchor: centered.
 * - `canvas`: the canvas fills everything right of the sidebar, so NO side of it
 *   has room for a tooltip. `auto` picked the least-bad side (left, into the
 *   sidebar's 240px) and walked 148px off-screen. Pinned to `left` with flipping
 *   off, the clamp lands it predictably at the left of the viewport, vertically
 *   centred, over the sidebar and the Scene Queries panel's empty lower half,
 *   and away from the graph, which is framed in the open space to the right.
 *   No arrow: it would point at a target that fills the screen.
 * - Everything else is a real, bounded element: `auto` picks the roomiest side.
 *   One that opens something outside itself shows no overlay (`OPENS_OUTSIDE_ITSELF`).
 */
export const tourStepPlacement = (
  anchor: TourAnchorKey | undefined,
): Pick<Step, "placement" | "floatingOptions" | "hideOverlay"> => {
  if (anchor === undefined) return { placement: "center" };
  if (anchor === "canvas") {
    return {
      placement: "left",
      floatingOptions: { ...VIEWPORT_SAFE, flipOptions: false, hideArrow: true },
    };
  }
  return {
    // The Group key menu drops straight down from its button, where `auto` put the
    // tooltip, over the menu's first rows. Beside the button leaves the menu clear.
    placement: anchor === "group-control" ? "left" : "auto",
    floatingOptions: VIEWPORT_SAFE,
    ...(OPENS_OUTSIDE_ITSELF.has(anchor) ? { hideOverlay: true } : {}),
  };
};
