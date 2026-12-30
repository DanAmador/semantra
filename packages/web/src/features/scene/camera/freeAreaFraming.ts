import {
  largestFreeRect,
  unobstructedRect,
  useSceneObstructionsStore,
  type SceneObstructions,
  type SceneRect,
} from "@/features/shell/obstructions/sceneObstructions";
import type { FramingInsets } from "@/shared/types/camera";

/**
 * Camera framing into the part of the canvas the chrome leaves free (#108,
 * audit L1). Replaces task 09's fixed estimate (a third of the width, right
 * dock only, perspective only) with what the shell measures
 * (`useSceneObstructionsStore`, #86): the top chrome row, the bottom chrome
 * (the timeline band or the bottom row), and whichever dock columns are
 * open on either side.
 *
 * A frame first fits its sphere into the whole canvas, the way it always
 * has; `frameIntoFreeArea` then moves that fit into the free area:
 * - it scales the distance so the sphere keeps the margin it had against the
 *   canvas's short side against the free area's short side instead;
 * - it returns a camera-controls focal offset that puts the sphere's centre
 *   (the orbit point) at the free area's centre, in the same move as the
 *   fit, so orbiting still turns around the graph and the graph stays
 *   centred in the free area while it does.
 *
 * Works for both lenses. camera-controls always drives the perspective
 * camera, and the orthographic one copies its pose and sizes its frustum
 * from the same distance and field of view (`CameraLensTransition`), so at
 * the target the visible height is `2 * distance * tan(fov / 2)` in both.
 *
 * Two things changed with #206. The free area is the largest box clear of
 * each piece of chrome (`freeRectOf`), where it was the band between the top
 * and bottom rows. And Fit frames the graph's extent as the camera sees it
 * (`frameExtentIntoFreeArea`) where it framed a padded sphere; every other
 * frame (a result, a selection, a node) still fits its sphere through
 * `frameIntoFreeArea`.
 */

/** Nothing covers the canvas: frames exactly as a plain fit. */
export const NO_FRAMING_INSETS: FramingInsets = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 });

/**
 * If the chrome leaves less than this fraction of the canvas across (or up),
 * and less than `MIN_FREE_PX`, that axis's chrome is ignored. On a phone the
 * right dock covers the whole dock row, and framing into a sliver would
 * shrink the graph to nothing.
 */
export const MIN_FREE_FRACTION = 0.3;

/**
 * Room this wide (or high), in CSS px, is never too little, whatever share of
 * the canvas it is (#206). A drawer and its pane open over the left of a
 * desktop Scene leave a strip about 270 px wide of 1280: a fifth of the
 * canvas, and still room to show a graph in, where framing across the whole
 * width puts the graph behind them. On a phone the share decides, as before
 * (0.3 of 375 px is under this).
 */
export const MIN_FREE_PX = 240;

/** Whether `size` of `whole` is room enough to frame into (see `MIN_FREE_FRACTION`, `MIN_FREE_PX`). */
const isRoomEnough = (size: number, whole: number): boolean =>
  size >= Math.min(MIN_FREE_FRACTION * whole, MIN_FREE_PX);

/**
 * A dock only counts as a column the graph must stay clear of when it is at
 * least this fraction of the height between the top and bottom chrome. An
 * open dock card fills its column; the selection chip or a card folded to its
 * title bar is a sliver in a corner, and framing ignores it, as task 09's
 * "a collapsed group does not bias the frame" rule did.
 */
export const MIN_DOCK_COLUMN_FRACTION = 0.25;

const isDockColumn = (rect: SceneRect | null, chromeSpan: number): rect is SceneRect =>
  rect !== null && chromeSpan > 0 && rect.height >= MIN_DOCK_COLUMN_FRACTION * chromeSpan;

const fraction = (value: number, whole: number): number =>
  Number.isFinite(value) && value > 0 ? Math.min(value / whole, 1) : 0;

/**
 * The box a frame lands in. With the chrome measured card by card (#206) it
 * is the largest box clear of every card and of each open dock column: a card
 * in a corner (the brand card, the view cube) takes that corner, not a band
 * across the canvas. Measured by rows, the brand card's 165 px and the run
 * notice left 428 of an 800 px canvas, and a frame sized to that band asked
 * for more distance than the zoom-out limit allows. With only the rows
 * measured it is the band between them, as before.
 */
const freeRectOf = (o: SceneObstructions): SceneRect => {
  const chromeSpan = o.bottom - o.top;
  const rightDock = isDockColumn(o.rightDock, chromeSpan) ? o.rightDock : null;
  if (!o.cards) return unobstructedRect({ ...o, rightDock });
  const docks = [rightDock].filter((dock): dock is SceneRect => dock !== null);
  const free = largestFreeRect(o, [...o.cards, ...docks]);
  // A dock that leaves only a sliver (a phone's covers the whole dock row) is
  // not framed around: the cards alone decide.
  const sliver = !isRoomEnough(free.width, o.width) || !isRoomEnough(free.height, o.height);
  return docks.length > 0 && sliver ? largestFreeRect(o, o.cards) : free;
};

/** The measured chrome as framing insets. Pure; null (not measured yet) is no inset. */
export const framingInsetsFromObstructions = (o: SceneObstructions | null): FramingInsets => {
  if (!o || !(o.width > 0) || !(o.height > 0)) return NO_FRAMING_INSETS;
  const free = freeRectOf(o);
  const acrossIsFree = isRoomEnough(free.width, o.width);
  const upIsFree = isRoomEnough(free.height, o.height);
  return {
    top: upIsFree ? fraction(free.y, o.height) : 0,
    bottom: upIsFree ? fraction(o.height - (free.y + free.height), o.height) : 0,
    left: acrossIsFree ? fraction(free.x, o.width) : 0,
    right: acrossIsFree ? fraction(o.width - (free.x + free.width), o.width) : 0,
  };
};

/** The canvas's size in CSS px as the chrome was last measured, or undefined before that. */
export const readFramingCanvasSize = (): { width: number; height: number } | undefined => {
  const o = useSceneObstructionsStore.getState().obstructions;
  return o && o.width > 0 && o.height > 0 ? { width: o.width, height: o.height } : undefined;
};

/** The chrome as measured right now. */
export const readFramingInsets = (): FramingInsets =>
  framingInsetsFromObstructions(useSceneObstructionsStore.getState().obstructions);

export const hasFramingInsets = (insets: FramingInsets | undefined): insets is FramingInsets =>
  !!insets && (insets.top > 0 || insets.right > 0 || insets.bottom > 0 || insets.left > 0);

/**
 * How much farther to stand so a sphere fitted to the canvas's short side
 * fits the free area's short side with the same margin. 1 with no insets.
 * Heights are the unit, so the canvas is `aspect` wide and 1 tall.
 */
export const freeAreaDistanceScale = (insets: FramingInsets, aspect: number): number => {
  if (!(aspect > 0) || !Number.isFinite(aspect)) return 1;
  const freeWidth = aspect * (1 - insets.left - insets.right);
  const freeHeight = 1 - insets.top - insets.bottom;
  if (!(freeWidth > 0) || !(freeHeight > 0)) return 1;
  return Math.min(aspect, 1) / Math.min(freeWidth, freeHeight);
};

/** A camera-controls distance limit, or `fallback` when it is unset or NaN. */
const distanceLimit = (value: number | undefined, fallback: number): number =>
  typeof value === "number" && !Number.isNaN(value) ? value : fallback;

/**
 * Clamps `distance` to a camera-controls instance's own limits, as its
 * `dollyTo` will, so an offset worked out for the result matches where the
 * camera really ends up. Unset limits are ignored.
 */
export const clampToControlsDistance = (
  controls: { readonly minDistance?: number; readonly maxDistance?: number },
  distance: number,
): number =>
  Math.min(
    distanceLimit(controls.maxDistance, Number.POSITIVE_INFINITY),
    Math.max(distanceLimit(controls.minDistance, 0), distance),
  );

export interface FreeAreaFrame {
  /** Camera-to-target distance. */
  distance: number;
  /**
   * For `CameraControls.setFocalOffset(x, y, 0)`: world units along the
   * camera's right (x) and DOWN (y) axes, the library's convention. The
   * camera shifts by it, so the target lands off centre by the opposite.
   */
  focalOffset: { x: number; y: number };
}

/**
 * Moves a whole-canvas fit into the free area. `fitDistance` is the distance
 * that fits the sphere into the whole canvas (camera-controls'
 * `getDistanceToFitSphere`, or Fit's own padded distance); `clampDistance`
 * applies the controls' own distance limits, so the offset matches the
 * distance the camera really ends at. Pure.
 */
export const frameIntoFreeArea = ({
  fitDistance,
  verticalFovDegrees,
  aspect,
  insets,
  clampDistance = (distance) => distance,
}: {
  fitDistance: number;
  /** The perspective camera's vertical field of view, degrees. */
  verticalFovDegrees: number;
  /** Canvas width / height. */
  aspect: number;
  insets: FramingInsets;
  clampDistance?: (distance: number) => number;
}): FreeAreaFrame => {
  const distance = clampDistance(fitDistance * freeAreaDistanceScale(insets, aspect));
  const halfHeight = distance * Math.tan((verticalFovDegrees * Math.PI) / 360);
  if (!(halfHeight > 0) || !Number.isFinite(halfHeight) || !(aspect > 0) || !Number.isFinite(aspect)) {
    return { distance, focalOffset: { x: 0, y: 0 } };
  }
  return {
    distance,
    focalOffset: {
      // The free area's centre sits (left - right) half-widths right of the
      // canvas centre; the camera shifts the other way to put the target there.
      x: (insets.right - insets.left) * halfHeight * aspect,
      y: (insets.bottom - insets.top) * halfHeight,
    },
  };
};

/**
 * A point as the camera sees it: its offset from the orbit target along the
 * camera's right and up axes, and towards the camera (world units).
 */
export interface ViewPoint {
  right: number;
  up: number;
  toward: number;
}

/**
 * The share of a free span of `freePx` CSS px that a frame may fill: `fill`, or less where each side
 * would keep under `minMarginPx` (never under half).
 */
export const fillShare = (fill: number, minMarginPx: number, freePx: number): number =>
  minMarginPx > 0 && freePx > 0 ? Math.min(fill, Math.max(0.5, 1 - (2 * minMarginPx) / freePx)) : fill;

/**
 * Frames what the points show, not a sphere around them (#206): a distance,
 * and the focal offset, at which every point lands inside the free area
 * shrunk to `fill` of its width and height. In the orthographic lens it is
 * the nearest such distance; in perspective it can be farther than it must
 * (see below). The view direction is kept,
 * as in every other frame, so the points' extent is the one seen from where
 * the camera looks: a layout taller than it is wide is sized by its height,
 * and the width it does not use is not paid for. A sphere asks for room on
 * every side for a radius the layout only has along one axis, and then for
 * that whole sphere to fit the free area's short side.
 *
 * The orthographic lens draws every depth at the target's scale, so the
 * extent alone decides. In perspective a point nearer the camera spreads
 * wider on screen, so each point's depth (`toward`) counts: when the
 * orthographic distance does not hold every point, the distance is searched
 * for (the span the camera may sit in only widens as it backs away). When it
 * does hold them it is kept, although points that sit behind the target draw
 * smaller and would allow a nearer frame: nothing is cut off, the frame is
 * only looser than it has to be.
 *
 * `minMarginPx` and `canvasPx` keep at least that many pixels between the
 * points and each edge of the free area: a share alone leaves a phone's
 * 393 px some 20 px a side, where a Group's name and territory are cut off.
 * A wide canvas keeps the share's larger margin.
 *
 * `minHalfExtent` keeps a lone node or a tight cluster from filling the
 * screen: the extent counts as reaching at least that far each way, on both
 * axes. `clampDistance` applies the controls' own limits. The offset is worked out
 * at the distance the camera really ends at, and centres the points' extent
 * (not the target) in the free area, so a layout that reaches farther on one
 * side of its centroid is not framed for that reach on both. Pure.
 */
export const frameExtentIntoFreeArea = ({
  points,
  verticalFovDegrees,
  aspect,
  insets,
  fill,
  perspective,
  minHalfExtent = 0,
  minMarginPx = 0,
  canvasPx,
  clampDistance = (distance) => distance,
}: {
  points: readonly ViewPoint[];
  /** The perspective camera's vertical field of view, degrees. */
  verticalFovDegrees: number;
  /** Canvas width / height. */
  aspect: number;
  insets: FramingInsets;
  /** Share of the free area's width and height the points may span, 0..1. */
  fill: number;
  /** True for the perspective lens, false for the orthographic one. */
  perspective: boolean;
  /** World units. */
  minHalfExtent?: number;
  /** CSS px kept clear between the points and each edge of the free area, with `canvasPx`. */
  minMarginPx?: number;
  /** The canvas's size in CSS px; without it only `fill` sets the margin. */
  canvasPx?: { width: number; height: number };
  clampDistance?: (distance: number) => number;
}): FreeAreaFrame => {
  const tanUp = Math.tan((verticalFovDegrees * Math.PI) / 360);
  const usable = tanUp > 0 && Number.isFinite(tanUp) && aspect > 0 && Number.isFinite(aspect) && fill > 0;
  const seen = points.length > 0 ? points : [{ right: 0, up: 0, toward: 0 }];
  const freeWidth = 1 - insets.left - insets.right;
  const freeHeight = 1 - insets.top - insets.bottom;
  const whole = !(freeWidth > 0) || !(freeHeight > 0);
  const fillAcross = (free: number, canvasSide: number | undefined): number =>
    fillShare(fill, minMarginPx, free * (canvasSide ?? 0));
  // In half-canvas units (the canvas runs -1..1 on each axis): where the free
  // area's centre is, and how far from it a point may land.
  const axes = [
    {
      centre: whole ? 0 : insets.left - insets.right,
      half: (whole ? 1 : freeWidth) * fillAcross(whole ? 1 : freeWidth, canvasPx?.width),
      tan: tanUp * aspect,
      of: (point: ViewPoint) => point.right,
    },
    {
      centre: whole ? 0 : insets.bottom - insets.top,
      half: (whole ? 1 : freeHeight) * fillAcross(whole ? 1 : freeHeight, canvasPx?.height),
      tan: tanUp,
      of: (point: ViewPoint) => point.up,
    },
  ];
  type Axis = (typeof axes)[number];

  /** Where along `axis` the camera may sit, `distance` from the target, with every point inside. */
  const span = (axis: Axis, distance: number): { low: number; high: number } => {
    let low = Number.NEGATIVE_INFINITY;
    let high = Number.POSITIVE_INFINITY;
    for (const point of seen) {
      const reach = (perspective ? distance - point.toward : distance) * axis.tan;
      low = Math.max(low, axis.of(point) - (axis.centre + axis.half) * reach);
      high = Math.min(high, axis.of(point) - (axis.centre - axis.half) * reach);
    }
    return { low, high };
  };
  const nearest = seen.reduce((most, point) => Math.max(most, point.toward), Number.NEGATIVE_INFINITY);
  const fits = (distance: number): boolean =>
    (!perspective || distance > nearest) &&
    axes.every((axis) => {
      const { low, high } = span(axis, distance);
      return low <= high;
    });

  let needed = 0;
  if (usable) {
    // The orthographic answer: each axis's extent against the room it has.
    for (const axis of axes) {
      let least = Number.POSITIVE_INFINITY;
      let most = Number.NEGATIVE_INFINITY;
      for (const point of seen) {
        least = Math.min(least, axis.of(point));
        most = Math.max(most, axis.of(point));
      }
      needed = Math.max(needed, Math.max((most - least) / 2, minHalfExtent) / (axis.half * axis.tan));
    }
    if (perspective && !fits(needed)) {
      let near = needed;
      let far = Math.max(needed, nearest, 1);
      for (let step = 0; step < 60 && !fits(far); step += 1) far *= 2;
      for (let step = 0; step < 40; step += 1) {
        const middle = (near + far) / 2;
        if (fits(middle)) far = middle;
        else near = middle;
      }
      needed = far;
    }
  }

  const distance = clampDistance(needed);
  if (!usable || !(distance > 0) || !Number.isFinite(distance)) return { distance, focalOffset: { x: 0, y: 0 } };
  const [across, up] = axes.map((axis) => {
    const { low, high } = span(axis, distance);
    return (low + high) / 2;
  });
  // camera-controls' focal offset runs along the camera's right and DOWN axes.
  return { distance, focalOffset: { x: across, y: 0 - up } };
};
