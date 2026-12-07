import { create } from "zustand";

/**
 * Marks an element that covers part of the Scene from outside the chrome's
 * zones grid (a drawer, its pane), so camera framing stays clear of it (#206).
 * An element opts in by carrying the attribute, with any value; it is
 * measured as one more card (`SceneObstructions.cards`) while it is in the
 * document, and again whenever it appears, goes or changes size.
 */
export const SCENE_OBSTRUCTION_ATTR = "data-scene-obstruction";

/** A box in CSS px relative to the scene's (the canvas's) top-left corner. */
export interface SceneRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * What the scene chrome covers (#86). Camera framing frames into the part of
 * the canvas nothing covers (#108, `features/scene/camera/freeAreaFraming.ts`).
 */
export interface SceneObstructions {
  /** The scene's own size. */
  width: number;
  height: number;
  /** Where the top chrome row (brand card, toolbar, view cube) ends. */
  top: number;
  /** Where the bottom chrome (the timeline band, else the bottom row) starts. */
  bottom: number;
  /** The right dock (selection chip, inspector, power panels), when showing. */
  rightDock: SceneRect | null;
  /**
   * Each piece of chrome in the top row, the timeline band and the bottom row,
   * as its own box, and each element marked `SCENE_OBSTRUCTION_ATTR` (#206).
   * `top` and `bottom` are the rows' edges, so one tall card in a corner (the
   * brand card) counts there as a band across the whole canvas; camera
   * framing reads these instead (`largestFreeRect`). Missing when only the
   * rows were measured.
   */
  cards?: readonly SceneRect[];
}

const union = (rects: readonly SceneRect[]): SceneRect | null => {
  const shown = rects.filter((rect) => rect.width > 0 && rect.height > 0);
  if (shown.length === 0) return null;
  const x = Math.min(...shown.map((rect) => rect.x));
  const y = Math.min(...shown.map((rect) => rect.y));
  const right = Math.max(...shown.map((rect) => rect.x + rect.width));
  const bottom = Math.max(...shown.map((rect) => rect.y + rect.height));
  return { x, y, width: right - x, height: bottom - y };
};

/** Obstructions from measured boxes; pure, so it tests without a layout engine. */
export const obstructionsFromRects = ({
  scene,
  topRow,
  timeline,
  bottomRow,
  rightDock,
  cards,
}: {
  scene: { width: number; height: number };
  topRow: SceneRect | null;
  timeline: SceneRect | null;
  bottomRow: SceneRect | null;
  rightDock: readonly SceneRect[];
  cards?: readonly SceneRect[];
}): SceneObstructions => {
  const bottomEdge =
    timeline && timeline.height > 0 ? timeline.y : bottomRow && bottomRow.height > 0 ? bottomRow.y : scene.height;
  return {
    width: scene.width,
    height: scene.height,
    top: topRow ? topRow.y + topRow.height : 0,
    bottom: bottomEdge,
    rightDock: union(rightDock),
    ...(cards ? { cards: cards.filter((card) => card.width > 0 && card.height > 0) } : {}),
  };
};

/**
 * The largest box nothing covers: between the top chrome and the bottom
 * chrome and left of the right dock.
 */
export const unobstructedRect = (o: SceneObstructions): SceneRect => {
  const x = 0;
  const right = o.rightDock ? o.rightDock.x : o.width;
  const y = o.top;
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, o.bottom - y) };
};

/**
 * The largest box inside a `width` by `height` canvas that none of `cards`
 * overlaps: the one with the longest short side, then the largest area (a
 * frame fits what it shows into the short side first). Pure. Every candidate
 * runs between two card edges (or canvas edges) across, and fills a gap the
 * cards over that span leave free up and down; with the dozen cards the
 * chrome has, that is a few hundred candidates.
 */
export const largestFreeRect = (
  { width, height }: { width: number; height: number },
  cards: readonly SceneRect[],
): SceneRect => {
  const inside = cards
    .map((card) => ({
      left: Math.max(0, card.x),
      right: Math.min(width, card.x + card.width),
      top: Math.max(0, card.y),
      bottom: Math.min(height, card.y + card.height),
    }))
    .filter((card) => card.right > card.left && card.bottom > card.top);
  const edges = [...new Set([0, width, ...inside.flatMap((card) => [card.left, card.right])])].sort((a, b) => a - b);

  let best: SceneRect = { x: 0, y: 0, width: 0, height: 0 };
  const consider = (x: number, y: number, w: number, h: number) => {
    const short = Math.min(w, h);
    const bestShort = Math.min(best.width, best.height);
    if (short > bestShort || (short === bestShort && w * h > best.width * best.height)) {
      best = { x, y, width: w, height: h };
    }
  };
  for (let i = 0; i < edges.length; i += 1) {
    for (let j = i + 1; j < edges.length; j += 1) {
      const left = edges[i];
      const right = edges[j];
      const over = inside
        .filter((card) => card.left < right && card.right > left)
        .sort((a, b) => a.top - b.top);
      let free = 0;
      for (const card of over) {
        if (card.top > free) consider(left, free, right - left, card.top - free);
        free = Math.max(free, card.bottom);
      }
      if (height > free) consider(left, free, right - left, height - free);
    }
  }
  return best;
};

const sameRect = (a: SceneRect | null, b: SceneRect | null) =>
  a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);

const sameCards = (a: readonly SceneRect[] | undefined, b: readonly SceneRect[] | undefined) =>
  a === b || (!!a && !!b && a.length === b.length && a.every((card, index) => sameRect(card, b[index])));

const sameObstructions = (a: SceneObstructions | null, b: SceneObstructions | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.width === b.width &&
    a.height === b.height &&
    a.top === b.top &&
    a.bottom === b.bottom &&
    sameRect(a.rightDock, b.rightDock) &&
    sameCards(a.cards, b.cards));

interface SceneObstructionsState {
  obstructions: SceneObstructions | null;
  setObstructions: (next: SceneObstructions | null) => void;
}

/** Shell-owned, measured each time the chrome's geometry changes. Never a query. */
export const useSceneObstructionsStore = create<SceneObstructionsState>((set, get) => ({
  obstructions: null,
  setObstructions: (next) => {
    if (sameObstructions(get().obstructions, next)) return;
    set({ obstructions: next });
  },
}));
