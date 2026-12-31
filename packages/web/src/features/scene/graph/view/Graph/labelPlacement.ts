/**
 * Where each drawn label sits this frame, so no two cover each other (ticket semantra/obsidian-demo/153,
 * the walk's pick drawn over its note's name). Pure: the labels' boxes on screen in, a shift and a
 * hide per label out. Nodes never move for a label; only the label slides, and only a little.
 *
 * Pinned labels (the selection, a hovered node, the walk's pick, a path's ends: `labelRankInputs.ts`)
 * always show, so they are placed first, each slid the shortest way (`nudgeLabelBox`) off the canvas
 * edge, the Group names and every pinned label placed before it. The selection goes first and keeps
 * its place unless an edge or a Group name moves it; a hovered node's label stays where the pointer
 * found it. The budget's labels (`labelBudget.ts`) are already kept off each other and off the pinned
 * labels' resting boxes; one a slid pinned label lands on steps aside: it is hidden, and fades out.
 *
 * The caller eases each label toward its place (`easeLabelPlacement`), so a slide or a hide is never
 * a jump.
 */

import type { Rect } from "./labelBudget";
import { NUDGE_MARGIN_PX, nudgeLabelBox, type Nudge } from "./labelNudge";

/** Clear space (CSS px) a budget label keeps from a pinned label before it steps aside. */
const YIELD_GAP_PX = 2;

export interface LabelPlacementInput {
  id: string;
  /** The label's box at rest on screen, in CSS pixels from the canvas's top-left corner. */
  box: Rect;
  /** Always shown: placed first, and slid clear of the labels placed before it. */
  pinned: boolean;
  /** A pinned label that keeps its place (a hovered node's, under the pointer); others slide off it. */
  stayPut: boolean;
  /** A pinned label placed before the other pinned ones (the selection's). */
  first: boolean;
  /**
   * A numbered name's dot (an Ask answer's list). The name is read against its dot, so it touches it:
   * right above or below, clear of every other numbered dot and pinned label (`besideDot`). Group
   * names do not move it; they hide under it (`hoveredNameBoxes.ts`).
   */
  dot?: Rect;
  /** The furthest (CSS px) this pinned label may slide: past it, it would name another dot, so it is left out. */
  reach?: number;
}

export interface LabelPlacement {
  /** How far to slide the label right and down, CSS px. */
  dx: number;
  dy: number;
  /** The way it slid, for the next frame (`Nudge.way`, or the spot `besideDot` took). */
  way: number;
  /** A budget label a pinned one covers, or a pinned one with no room within its reach: not drawn this frame. */
  hidden: boolean;
}

const rank = (item: LabelPlacementInput): number => (!item.pinned ? 3 : item.first ? 0 : item.stayPut ? 1 : 2);

const byPlacementOrder = (a: LabelPlacementInput, b: LabelPlacementInput): number =>
  rank(a) - rank(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const covers = (a: Rect, b: Rect): boolean =>
  a.x0 < b.x1 + YIELD_GAP_PX && a.x1 + YIELD_GAP_PX > b.x0 && a.y0 < b.y1 + YIELD_GAP_PX && a.y1 + YIELD_GAP_PX > b.y0;

/** How far a numbered name's middle sits from its dot, as a share of the way to its corner; the first free one wins. */
const DOT_SPOTS = [0, -0.5, 0.5, -0.9, 0.9];

/**
 * The first free spot for `box` against its `dot`: above it, then below, each centred, then shifted
 * to a side. The spot it had last frame (`lastWay`) wins while it is free, so a moving camera does not
 * make it hop. False, with `out` untouched, when every spot is taken.
 */
const besideDot = (
  box: Rect,
  dot: Rect,
  width: number,
  height: number,
  others: readonly Rect[],
  out: Nudge,
  lastWay: number,
): boolean => {
  const half = (box.x1 - box.x0) / 2;
  const tall = box.y1 - box.y0;
  const middle = (dot.x0 + dot.x1) / 2;
  const trySpot = (way: number): boolean => {
    const x0 = middle + DOT_SPOTS[(way - 1) % DOT_SPOTS.length] * half - half;
    const y0 = way <= DOT_SPOTS.length ? dot.y0 - YIELD_GAP_PX - tall : dot.y1 + YIELD_GAP_PX;
    const spot = { x0, x1: x0 + 2 * half, y0, y1: y0 + tall };
    if (spot.x0 < NUDGE_MARGIN_PX || spot.y0 < NUDGE_MARGIN_PX) return false;
    if (spot.x1 > width - NUDGE_MARGIN_PX || spot.y1 > height - NUDGE_MARGIN_PX) return false;
    if (others.some((other) => other !== dot && covers(spot, other))) return false;
    Object.assign(out, { dx: spot.x0 - box.x0, dy: spot.y0 - box.y0, way });
    return true;
  };
  if (lastWay >= 1 && lastWay <= DOT_SPOTS.length * 2 && trySpot(lastWay)) return true;
  for (let way = 1; way <= DOT_SPOTS.length * 2; way += 1) if (trySpot(way)) return true;
  return false;
};

const scratchNudge: Nudge = { dx: 0, dy: 0, way: 0 };

/**
 * Places `items` on a `width` by `height` canvas around `obstacles` (the Group names). `lastWays` is
 * each label's `way` from the last frame. Writes every item's place into `out`, which is cleared first.
 * Sorts `items` in place (the caller's array is reused frame to frame).
 */
export const placeLabels = (
  items: LabelPlacementInput[],
  width: number,
  height: number,
  obstacles: readonly Rect[],
  lastWays: ReadonlyMap<string, number>,
  out: Map<string, LabelPlacement>,
): void => {
  out.clear();
  items.sort(byPlacementOrder);
  const taken: Rect[] = [...obstacles];
  const pinnedBoxes: Rect[] = [];
  const dots = items.flatMap((item) => item.dot ?? []);
  for (const item of items) {
    const { box } = item;
    if (!item.pinned) {
      out.set(item.id, { dx: 0, dy: 0, way: 0, hidden: pinnedBoxes.some((other) => covers(box, other)) });
      continue;
    }
    let dx = 0;
    let dy = 0;
    let way = 0;
    if (!item.stayPut) {
      const lastWay = lastWays.get(item.id) ?? 0;
      const others = item.dot ? [...dots, ...pinnedBoxes] : taken;
      if (!item.dot || !besideDot(box, item.dot, width, height, others, scratchNudge, lastWay)) {
        nudgeLabelBox(box, width, height, others, scratchNudge, lastWay);
      }
      ({ dx, dy, way } = scratchNudge);
    }
    if (item.reach !== undefined && Math.hypot(dx, dy) > item.reach) {
      out.set(item.id, { dx: 0, dy: 0, way: 0, hidden: true });
      continue;
    }
    const placed = { x0: box.x0 + dx, x1: box.x1 + dx, y0: box.y0 + dy, y1: box.y1 + dy };
    taken.push(placed);
    pinnedBoxes.push(placed);
    out.set(item.id, { dx, dy, way, hidden: false });
  }
};

/** Half the side of the square a numbered name keeps clear around its dot, CSS px. */
const DOT_HALF_PX = 6;

/** The square on screen around a dot, from where it projects (-1 to 1 on both axes). */
export const dotBoxAt = (spot: { x: number; y: number }, canvas: { width: number; height: number }): Rect => {
  const x = ((spot.x + 1) / 2) * canvas.width;
  const y = ((1 - spot.y) / 2) * canvas.height;
  return { x0: x - DOT_HALF_PX, x1: x + DOT_HALF_PX, y0: y - DOT_HALF_PX, y1: y + DOT_HALF_PX };
};

/** How fast a label eases toward its place: the share of the way left it covers in one second is 1 - e^(-rate). */
export const LABEL_EASE_RATE = 14;
/** Closer than this (CSS px, and opacity) counts as there: the frame loop stops asking for frames. */
const SETTLED = 0.25;
const SETTLED_ALPHA = 0.01;

/** A label's eased place and visibility, carried frame to frame. */
export interface EasedLabel {
  dx: number;
  dy: number;
  /** 1 drawn, 0 stepped aside. */
  alpha: number;
}

/**
 * Moves `eased` toward `target` over `deltaSeconds`; returns whether it is still on its way (the
 * caller asks for another frame). A long frame (a tab coming back) lands it at once.
 */
export const easeLabelPlacement = (eased: EasedLabel, target: LabelPlacement, deltaSeconds: number): boolean => {
  const t = 1 - Math.exp(-LABEL_EASE_RATE * Math.max(0, deltaSeconds));
  const alpha = target.hidden ? 0 : 1;
  eased.dx += (target.dx - eased.dx) * t;
  eased.dy += (target.dy - eased.dy) * t;
  eased.alpha += (alpha - eased.alpha) * t;
  const moving =
    Math.abs(target.dx - eased.dx) > SETTLED || Math.abs(target.dy - eased.dy) > SETTLED || Math.abs(alpha - eased.alpha) > SETTLED_ALPHA;
  if (!moving) {
    eased.dx = target.dx;
    eased.dy = target.dy;
    eased.alpha = alpha;
  }
  return moving;
};
