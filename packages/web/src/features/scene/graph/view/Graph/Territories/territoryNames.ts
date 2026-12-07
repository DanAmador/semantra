/**
 * Territory names on the map (#124), with semantic zoom, after the grouping prototype the owner
 * approved (`.scratch/hierarchy/prototypes/grouping-ui`, `updateLabels`). Pure: screen-space
 * candidates in, the names to show out. The territory layer measures the candidates (each
 * Group's projected centroid and screen radius) and draws the result as a DOM overlay.
 *
 * - At fit only the big names show: the families of a nested Grouping, the largest Groups of a
 *   flat one. Zooming in brings in the inner names, once their family fills enough screen.
 * - A Group under 3 nodes, or one gathering the small ones ("other in ..."), needs a lot more
 *   screen before it gets a name, and inner names wait until you zoom past fit (the whole
 *   scene's screen size), so a family spread over an unarranged layout never floods the map.
 * - Names sit at their Group's screen centroid and never overlap: greedy, highest priority first
 *   (a hovered name, then families, then Groups, then inner Groups, each by screen size).
 * - Hysteresis (the Jul 24 label-flicker lesson): a name already shown keeps its place a little
 *   past the point where a new one would appear, and wins a tie against a newcomer.
 */

import type { TerritoryTarget } from "./outlineTerritories";

export type TerritoryNameTier =
  /** A family of a nested Grouping, holding more than one region. */
  | "family"
  /** A region that is its own family: every Group of a flat Grouping. */
  | "region"
  /** A region inside a family of several. */
  | "inner";

/** A name the map can show: which Group it names, in which tier, and how many nodes it holds. */
export interface TerritoryNameEntry {
  key: string;
  text: string;
  tier: TerritoryNameTier;
  /** Members; an inner name shows it after the text. */
  count: number;
  target: TerritoryTarget;
  /** It gathers Groups too small to stand alone ("other in ..."). */
  other?: boolean;
}

export interface TerritoryNameCandidate {
  key: string;
  text: string;
  tier: TerritoryNameTier;
  /** Visible members. */
  count: number;
  /** The Group's screen centroid, in CSS pixels from the canvas's top-left corner. */
  x: number;
  y: number;
  /** The Group's screen radius, in CSS pixels. */
  radius: number;
  /** An inner name's family's screen radius: inner names wait until the family fills enough screen. */
  parentRadius?: number;
  /** Hovered: always named, and first. */
  hot?: boolean;
  /** It gathers Groups too small to stand alone: named last, and only with a lot of screen. */
  other?: boolean;
}

export interface PlacedTerritoryName {
  key: string;
  tier: TerritoryNameTier;
  x: number;
  y: number;
  /** CSS pixels. */
  fontSize: number;
  /** A family name fades once you are inside it, so its inner names take over. */
  opacity: number;
}

export interface TerritoryNamePlacementOptions {
  /** Canvas size in CSS pixels. */
  width: number;
  height: number;
  /** Keys shown by the last placement, for hysteresis. */
  previous?: ReadonlySet<string>;
  /** The whole scene's screen radius (px): inner names wait until it is past fit. */
  sceneRadius?: number;
}

/** Most names on a desktop screen, and on a phone-sized one. */
export const TERRITORY_NAME_BUDGET = 26;
export const TERRITORY_NAME_BUDGET_COMPACT = 9;
/** Below this width the screen counts as phone-sized. */
const COMPACT_WIDTH = 640;

/** A family is named once its screen radius reaches this share of the screen's short side. */
const FAMILY_MIN_SHARE = 0.035;
/** Inner names show once their family's screen radius reaches this share. */
const INNER_FAMILY_SHARE = 0.3;
/** Inner names show once the whole scene's screen radius reaches this share (zoomed past fit). */
const INNER_SCENE_SHARE = 0.55;
/** A Group gathering the small ones ranks this far below the others of its tier. */
const OTHER_PENALTY = 500;
/** Past this share you are inside the family: its name fades. */
const FAMILY_INSIDE_SHARE = 0.5;
const FAMILY_INSIDE_OPACITY = 0.4;
/** Smallest screen radius (px) that earns a name: a Group, an inner Group, a Group under 3 nodes. */
const REGION_MIN_RADIUS = 16;
const INNER_MIN_RADIUS = 24;
const TINY_MIN_RADIUS = 44;
const TINY_COUNT = 3;
/** A name already shown keeps it down to this share of every threshold. */
const HYSTERESIS = 0.85;
const SHOWN_BONUS = 25;
const HOT_BONUS = 1e6;
/** Centroids this far past the canvas edge (px) still count, so a name slides out rather than pops. */
const EDGE_SLACK_X = 40;
const EDGE_SLACK_Y = 20;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** A name's box, in CSS pixels, from its text and size (estimated, never measured: deterministic). */
export const territoryNameBox = (
  name: Pick<PlacedTerritoryName, "tier" | "x" | "y" | "fontSize">,
  text: string,
): { x0: number; x1: number; y0: number; y1: number } => {
  // Top names are uppercase and letter-spaced; inner names carry a count after the text.
  const width =
    name.tier === "inner"
      ? (text.length + 4) * name.fontSize * 0.56 + 10
      : text.length * name.fontSize * 0.78 + 10;
  const height = name.fontSize * 1.35 + 4;
  return { x0: name.x - width / 2, x1: name.x + width / 2, y0: name.y - height / 2, y1: name.y + height / 2 };
};

interface Ranked {
  candidate: TerritoryNameCandidate;
  priority: number;
  fontSize: number;
  opacity: number;
}

export const placeTerritoryNames = (
  candidates: readonly TerritoryNameCandidate[],
  { width, height, previous, sceneRadius }: TerritoryNamePlacementOptions,
): PlacedTerritoryName[] => {
  if (!(width > 0) || !(height > 0)) return [];
  const base = Math.min(width, height);
  const compact = width < COMPACT_WIDTH;
  const budget = compact ? TERRITORY_NAME_BUDGET_COMPACT : TERRITORY_NAME_BUDGET;

  const ranked: Ranked[] = [];
  for (const candidate of candidates) {
    const { x, y, radius } = candidate;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(radius)) continue;
    if (x < -EDGE_SLACK_X || x > width + EDGE_SLACK_X || y < -EDGE_SLACK_Y || y > height + EDGE_SLACK_Y) continue;
    const shown = previous?.has(candidate.key) === true;
    const hot = candidate.hot === true;
    const slack = shown ? HYSTERESIS : 1;
    const minRadius = (threshold: number) => radius >= threshold * slack;
    const small = candidate.count < TINY_COUNT || candidate.other === true;

    let priority: number;
    let fontSize: number;
    let opacity = 1;
    switch (candidate.tier) {
      case "family": {
        if (!hot && !minRadius(Math.max(base * FAMILY_MIN_SHARE, candidate.other ? TINY_MIN_RADIUS : 0))) continue;
        const inside = radius > base * FAMILY_INSIDE_SHARE;
        opacity = inside ? FAMILY_INSIDE_OPACITY : 1;
        fontSize = clamp(9 + radius * 0.05, 10.5, compact ? 14 : 19);
        priority = 5000 + radius * (inside ? 0.1 : 1);
        break;
      }
      case "region": {
        if (!hot && !minRadius(small ? TINY_MIN_RADIUS : REGION_MIN_RADIUS)) continue;
        fontSize = clamp(8.5 + radius * 0.06, 10.5, compact ? 14 : 17.5);
        priority = 3000 + radius;
        break;
      }
      case "inner": {
        if (!hot) {
          if (sceneRadius !== undefined && sceneRadius < base * INNER_SCENE_SHARE * slack) continue;
          if ((candidate.parentRadius ?? 0) < base * INNER_FAMILY_SHARE * slack) continue;
          if (!minRadius(small ? TINY_MIN_RADIUS : INNER_MIN_RADIUS)) continue;
        }
        fontSize = clamp(7.5 + radius * 0.06, 10.5, compact ? 12.5 : 14);
        priority = 1000 + radius;
        break;
      }
    }
    if (candidate.other) priority -= OTHER_PENALTY;
    if (shown) priority += SHOWN_BONUS;
    if (hot) priority += HOT_BONUS;
    ranked.push({ candidate, priority, fontSize, opacity });
  }

  ranked.sort(
    (a, b) =>
      b.priority - a.priority || (a.candidate.key < b.candidate.key ? -1 : a.candidate.key > b.candidate.key ? 1 : 0),
  );

  const placed: PlacedTerritoryName[] = [];
  const boxes: Array<ReturnType<typeof territoryNameBox>> = [];
  for (const { candidate, fontSize, opacity } of ranked) {
    if (placed.length >= budget) break;
    const name: PlacedTerritoryName = {
      key: candidate.key,
      tier: candidate.tier,
      x: candidate.x,
      y: candidate.y,
      fontSize: Math.round(fontSize * 10) / 10,
      opacity,
    };
    const box = territoryNameBox(name, candidate.text);
    if (boxes.some((other) => box.x0 < other.x1 && box.x1 > other.x0 && box.y0 < other.y1 && box.y1 > other.y0)) {
      continue;
    }
    boxes.push(box);
    placed.push(name);
  }
  return placed;
};
