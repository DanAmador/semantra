/**
 * Where a pinned label moves so it stays whole (ticket semantra/quiet-scene/141). Pinned labels
 * skip the label budget's overlap test on purpose (`labelBudget.ts`), so a selected node near
 * the Scene's edge drew its label cut off, and one under a Group name drew on top of it. Pure:
 * the label's box in, a shift in CSS pixels out. Nothing is hidden: the label only slides.
 *
 * The box is clamped inside the canvas, then stepped clear of each Group name it overlaps by
 * the shortest slide, then clamped again. A shift under `MIN_NUDGE_PX` is dropped, so a label
 * that is a hair over an edge does not twitch as the camera creeps.
 */
import type { Rect } from "./labelBudget";

/** Clear space (CSS px) kept between a label and the canvas edge, and between it and a Group name. */
export const NUDGE_MARGIN_PX = 4;
/** A shift smaller than this (CSS px) is dropped: a still camera never jitters. */
export const MIN_NUDGE_PX = 3;
/** The side a label slid to last frame keeps winning while it is at most this much longer (CSS px). */
const SIDE_STICK_PX = 8;
/** Steps clear of Group names; each step can push the box onto another, so it is bounded. */
const MAX_PASSES = 3;

export interface Nudge {
  dx: number;
  dy: number;
  /** The way the label slid off a name, up (-1) or down (1), 0 for none: the caller hands it back next frame. */
  way: number;
}

/** The shift that brings [lo, hi] inside [min, max]; a span wider than the room aligns to `min`. */
const fitAxis = (lo: number, hi: number, min: number, max: number): number => {
  if (hi - lo >= max - min || lo < min) return min - lo;
  return hi > max ? max - hi : 0;
};

/**
 * `out` receives how far to slide `box` right (`dx`) and down (`dy`), in CSS pixels from the
 * canvas's top-left corner; it is reused, so a frame loop allocates nothing. `lastWay` is the `way`
 * this label slid last frame: it keeps that side while the side is about as short, so a label near
 * a name's midline does not hop over it as the camera eases or the layout jitters.
 */
export const nudgeLabelBox = (
  box: Rect,
  width: number,
  height: number,
  obstacles: readonly Rect[],
  out: Nudge,
  lastWay = 0,
): Nudge => {
  const { x0, x1, y0, y1 } = box;
  let dx = fitAxis(x0, x1, NUDGE_MARGIN_PX, width - NUDGE_MARGIN_PX);
  let dy = fitAxis(y0, y1, NUDGE_MARGIN_PX, height - NUDGE_MARGIN_PX);

  // Once a slide went one way along an axis, later slides on it go the same way: two names
  // close together would otherwise push the label back and forth between them.
  let verticalWay = 0;
  let horizontalWay = 0;
  for (let pass = 0; pass < MAX_PASSES; pass += 1) {
    let moved = false;
    for (const o of obstacles) {
      const left = x0 + dx;
      const right = x1 + dx;
      const top = y0 + dy;
      const bottom = y1 + dy;
      if (
        !(left < o.x1 + NUDGE_MARGIN_PX && right > o.x0 - NUDGE_MARGIN_PX && top < o.y1 + NUDGE_MARGIN_PX && bottom > o.y0 - NUDGE_MARGIN_PX)
      ) {
        continue;
      }
      // The four slides that clear this name; the shortest wins (a tie goes up).
      const up = o.y0 - NUDGE_MARGIN_PX - bottom;
      const down = o.y1 + NUDGE_MARGIN_PX - top;
      const toLeft = o.x0 - NUDGE_MARGIN_PX - right;
      const toRight = o.x1 + NUDGE_MARGIN_PX - left;
      const free = -up <= down ? up : down;
      const kept = lastWay < 0 ? up : lastWay > 0 ? down : free;
      const vertical =
        verticalWay > 0 ? down : verticalWay < 0 ? up : Math.abs(kept) <= Math.abs(free) + SIDE_STICK_PX ? kept : free;
      const horizontal = horizontalWay > 0 ? toRight : horizontalWay < 0 ? toLeft : -toLeft <= toRight ? toLeft : toRight;
      if (Math.abs(vertical) <= Math.abs(horizontal)) {
        dy += vertical;
        verticalWay = Math.sign(vertical);
      } else {
        dx += horizontal;
        horizontalWay = Math.sign(horizontal);
      }
      moved = true;
    }
    if (!moved) break;
    // A slide clear of a name must not carry the label off the canvas.
    dx += fitAxis(x0 + dx, x1 + dx, NUDGE_MARGIN_PX, width - NUDGE_MARGIN_PX);
    dy += fitAxis(y0 + dy, y1 + dy, NUDGE_MARGIN_PX, height - NUDGE_MARGIN_PX);
  }

  out.dx = Math.abs(dx) < MIN_NUDGE_PX ? 0 : dx;
  out.dy = Math.abs(dy) < MIN_NUDGE_PX ? 0 : dy;
  out.way = verticalWay;
  return out;
};
