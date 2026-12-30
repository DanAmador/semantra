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
import { nudgeLabelBox, type Nudge } from "./labelNudge";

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
  /** The furthest (CSS px) this pinned label may slide: past it, it would name another dot, so it is left out. */
  reach?: number;
}

export interface LabelPlacement {
  /** How far to slide the label right and down, CSS px. */
  dx: number;
  dy: number;
  /** The way it slid, for the next frame (`Nudge.way`). */
  way: number;
  /** A budget label a pinned one covers, or a pinned one with no room within its reach: not drawn this frame. */
  hidden: boolean;
}

const rank = (item: LabelPlacementInput): number => (!item.pinned ? 3 : item.first ? 0 : item.stayPut ? 1 : 2);

const byPlacementOrder = (a: LabelPlacementInput, b: LabelPlacementInput): number =>
  rank(a) - rank(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const covers = (a: Rect, b: Rect): boolean =>
  a.x0 < b.x1 + YIELD_GAP_PX && a.x1 + YIELD_GAP_PX > b.x0 && a.y0 < b.y1 + YIELD_GAP_PX && a.y1 + YIELD_GAP_PX > b.y0;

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
      nudgeLabelBox(box, width, height, taken, scratchNudge, lastWays.get(item.id) ?? 0);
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
