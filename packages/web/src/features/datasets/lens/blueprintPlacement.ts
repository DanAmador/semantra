import { unobstructedRect, type SceneObstructions, type SceneRect } from "@/features/shell/obstructions/sceneObstructions";

/**
 * Where the Blueprint opens: a quarter of the Scene, the one the graph leaves emptiest, so the map
 * sits beside the graph rather than over it. Maximized, it takes the whole canvas as before. Pure.
 */

export type BlueprintCorner = "top-right" | "top-left" | "bottom-right" | "bottom-left";

/** Ties go to the first: the top right, then the rest in reading order from it. */
const CORNERS: readonly BlueprintCorner[] = ["top-right", "top-left", "bottom-right", "bottom-left"];

/** Smaller than this, a quarter is too cramped to read the map in: the whole free area is used. */
export const BLUEPRINT_MIN_SIZE = { width: 420, height: 300 } as const;

/** Space kept between the Blueprint and the chrome or canvas edges around it, in px. */
const MARGIN = 8;

const freeArea = (size: { width: number; height: number }, chrome: SceneObstructions | null): SceneRect =>
  chrome ? unobstructedRect(chrome) : { x: 0, y: 0, width: size.width, height: size.height };

const quarterOf = (free: SceneRect, corner: BlueprintCorner): SceneRect => {
  const width = free.width / 2;
  const height = free.height / 2;
  return {
    x: corner.endsWith("right") ? free.x + width : free.x,
    y: corner.startsWith("bottom") ? free.y + height : free.y,
    width,
    height,
  };
};

const overlap = (a: SceneRect, b: SceneRect): number =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/**
 * The quarter of the free area with the least in it: the share of the graph's nodes on screen
 * there, plus the share of it the chrome's cards cover.
 */
export const emptiestCorner = ({
  size,
  chrome,
  positions,
}: {
  size: { width: number; height: number };
  chrome: SceneObstructions | null;
  /** The graph's nodes on screen (`readScreenPositions`), when known. */
  positions: ReadonlyMap<string, { x: number; y: number }> | undefined;
}): BlueprintCorner => {
  const free = freeArea(size, chrome);
  const total = Math.max(1, positions?.size ?? 0);
  let best: BlueprintCorner = CORNERS[0]!;
  let bestScore = Infinity;
  for (const corner of CORNERS) {
    const quarter = quarterOf(free, corner);
    let inside = 0;
    if (positions) {
      const right = quarter.x + quarter.width;
      const bottom = quarter.y + quarter.height;
      for (const at of positions.values()) {
        if (at.x >= quarter.x && at.x < right && at.y >= quarter.y && at.y < bottom) inside += 1;
      }
    }
    const area = Math.max(1, quarter.width * quarter.height);
    const covered = (chrome?.cards ?? []).reduce((sum, card) => sum + overlap(card, quarter), 0) / area;
    const score = inside / total + covered;
    if (score < bestScore) {
      best = corner;
      bestScore = score;
    }
  }
  return best;
};

/**
 * The Blueprint's box in `corner`: that quarter of the area the chrome leaves free, inside a
 * margin. Where a quarter is too small to read the map in (`BLUEPRINT_MIN_SIZE`, a short window
 * is the usual case), the box grows from its corner only as far as it must, never past the free
 * area: it stays in its corner instead of jumping to half the Scene.
 */
export const blueprintCornerArea = ({
  size,
  chrome,
  corner,
}: {
  size: { width: number; height: number };
  chrome: SceneObstructions | null;
  corner: BlueprintCorner;
}): SceneRect => {
  const free = freeArea(size, chrome);
  const quarter = quarterOf(free, corner);
  const width = Math.min(free.width, Math.max(quarter.width, BLUEPRINT_MIN_SIZE.width + 2 * MARGIN));
  const height = Math.min(free.height, Math.max(quarter.height, BLUEPRINT_MIN_SIZE.height + 2 * MARGIN));
  const box = {
    x: corner.endsWith("right") ? free.x + free.width - width : free.x,
    y: corner.startsWith("bottom") ? free.y + free.height - height : free.y,
    width,
    height,
  };
  return {
    x: box.x + MARGIN,
    y: box.y + MARGIN,
    width: Math.max(0, box.width - 2 * MARGIN),
    height: Math.max(0, box.height - 2 * MARGIN),
  };
};

/** The room the Blueprint's title and controls take from the left edge, in px, all of them showing. */
export const BLUEPRINT_CONTROLS_WIDTH = 420;

/**
 * Where the Blueprint's row of title and controls starts: the top of the Scene, or right under the
 * chrome standing there (the Workspace card, and on a narrow Scene the toolbar), so neither covers
 * the other. Only what is over the row counts: the view cube in the far corner does not push it down.
 */
export const blueprintControlsTop = (chrome: SceneObstructions | null, height: number): number => {
  if (!chrome) return 0;
  if (!chrome.cards) return chrome.top;
  let top = 0;
  for (const card of [...chrome.cards].sort((a, b) => a.y - b.y)) {
    if (card.x < BLUEPRINT_CONTROLS_WIDTH && card.y < top + height && card.y + card.height > top) top = card.y + card.height;
  }
  // Cards all the way down (a phone's drawer) leave no gap: the top row's edge is the best there is.
  return top + height <= chrome.bottom ? top : Math.min(chrome.top, Math.max(0, chrome.bottom - height));
};
