import type { RelationCharacter } from "@semantra/core";

import { LENS_COPY } from "./lensCopy";
import {
  KIND_NAME_CHAR,
  KIND_NAME_MAX,
  LENS_MARGIN,
  TERRITORY_PAD,
  lensLayout,
  type LensArrow,
  type LensInput,
  type LensKind,
  type LensKindRef,
  type LensLayout,
} from "./lensModel";

import { fillMessage } from "@/features/datasets/drawer/datasetsCopy";

/**
 * Where the Blueprint lens draws each arrow (#159): pure geometry over a {@link LensLayout}, so
 * the same layout always draws the same picture. Arrows between two kinds share the gap between
 * them as gentle curves, bent together around any kind in their way; a kind's loops to itself go
 * in the widest arc its other arrows leave. Each arrow's chip then takes the first spot along its
 * line that covers no kind, kind name or other chip (`placeChips`).
 */

export interface Point {
  x: number;
  y: number;
}

export interface ArrowGeometry {
  arrow: LensArrow;
  /** The SVG path of the line. */
  path: string;
  /** The arrowhead's points, for a relation with a direction (contains, depends on). */
  head: Point[] | null;
  /** Where its chip goes: the first clear spot of `spots` once `placeChips` has run, else the first. */
  label: Point;
  /** Where along its line its chip may go, best first. */
  spots: Point[];
  /**
   * No spot was clear (`placeChips`): the chip is tucked away until its arrow or one of its kinds
   * is pointed at or focused, so a crowded map shows only the chips it has room for.
   */
  tucked?: true;
}

/** How each meaning is drawn: contains thick with an arrow, depends on thin with an arrow, is like dashed, links dotted. */
export const MEANING_STROKE: Record<
  RelationCharacter,
  { width: number; dash?: string; cap: "butt" | "round"; head: "filled" | "open" | null }
> = {
  containment: { width: 2.4, cap: "butt", head: "filled" },
  dependency: { width: 1.3, cap: "butt", head: "open" },
  similarity: { width: 1.4, dash: "6 4", cap: "butt", head: null },
  unknown: { width: 1.6, dash: "1 4", cap: "round", head: null },
};

/** Space between two arrows that join the same two kinds, in px, before scaling. */
const PARALLEL_SPACING = 26;
/** How far a pair's arrows bend, as one, to go around a kind in their way, per step, in px, before scaling. */
const BEND_STEP = 34;
/** The bends tried for a pair's arrows, in steps, in order: straight first, then either side, further each time. */
const BENDS = [0, 1, -1, 2, -2, 3, -3, 4, -4] as const;
/** Where along a line its chip is tried, in order: the middle first, then out towards the ends. */
const CHIP_TS = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74] as const;
/** How far a chip may sit off its line when no spot on it is clear, in px. */
const CHIP_NUDGE = 16;
/** How far a loop reaches past its circle, in px, before scaling. */
const LOOP_REACH = 40;
const HEAD_SIZE = 8;

const refId = (ref: LensKindRef): string => JSON.stringify([ref.sourceId, ref.key]);
const sameRef = (a: LensKindRef, b: LensKindRef): boolean => a.sourceId === b.sourceId && a.key === b.key;

const unit = (from: Point, to: Point): Point => {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  return { x: dx / length, y: dy / length };
};

const round = (value: number): number => Math.round(value * 10) / 10;
const pt = (point: Point): string => `${round(point.x)} ${round(point.y)}`;

/** A triangle (or chevron) whose tip is `tip`, pointing along `direction`. */
const arrowhead = (tip: Point, direction: Point): Point[] => {
  const back = { x: tip.x - direction.x * HEAD_SIZE, y: tip.y - direction.y * HEAD_SIZE };
  const side = { x: -direction.y * HEAD_SIZE * 0.55, y: direction.x * HEAD_SIZE * 0.55 };
  return [
    { x: back.x + side.x, y: back.y + side.y },
    tip,
    { x: back.x - side.x, y: back.y - side.y },
  ];
};

/** Where a kind's name sits: under its circle, or over it when an arrow comes in from below. */
export type NameSide = "below" | "above";

/** An arrow this close to straight down (or up) would run through a name there. */
const NAME_CLEAR = (35 * Math.PI) / 180;

const nameAngle = (side: NameSide): number => (side === "below" ? Math.PI / 2 : -Math.PI / 2);

/** How far apart two directions are, in radians (0 to pi). */
const angleBetween = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** Each kind's other ends: the kinds its arrows to other kinds reach, by `lensKindKey`. */
const partnersOf = (layout: LensLayout, kinds: ReadonlyMap<string, LensKind>): Map<string, LensKind[]> => {
  const partners = new Map<string, LensKind[]>();
  for (const arrow of layout.arrows) {
    if (sameRef(arrow.from, arrow.to)) continue;
    const from = kinds.get(refId(arrow.from));
    const to = kinds.get(refId(arrow.to));
    if (!from || !to) continue;
    partners.set(refId(from), [...(partners.get(refId(from)) ?? []), to]);
    partners.set(refId(to), [...(partners.get(refId(to)) ?? []), from]);
  }
  return partners;
};

const kindsByKey = (layout: LensLayout): Map<string, LensKind> => {
  const kinds = new Map<string, LensKind>();
  for (const dataset of layout.datasets) for (const kind of dataset.kinds) kinds.set(refId(kind), kind);
  return kinds;
};

/**
 * Where each kind's name goes, by `lensKindKey`: under its circle, unless an arrow comes in from
 * straight below and none from straight above, where it goes over it.
 */
export const kindNameSides = (layout: LensLayout): Map<string, NameSide> => {
  const kinds = kindsByKey(layout);
  const partners = partnersOf(layout, kinds);
  const sides = new Map<string, NameSide>();
  for (const [key, kind] of kinds) {
    const angles = (partners.get(key) ?? []).map((other) => Math.atan2(other.y - kind.y, other.x - kind.x));
    const blocked = (side: NameSide) => angles.some((angle) => angleBetween(angle, nameAngle(side)) < NAME_CLEAR);
    sides.set(key, blocked("below") && !blocked("above") ? "above" : "below");
  }
  return sides;
};

/**
 * The widest free arc around `kind`, between the directions of its arrows to other kinds and
 * its name's (straight down, or up when its name is over it).
 */
const freeArc = (kind: LensKind, others: readonly LensKind[], side: NameSide): { mid: number; gap: number } => {
  const name = nameAngle(side);
  if (others.length === 0) return { mid: -name, gap: Math.PI * 2 };
  const angles = [name, ...others.map((other) => Math.atan2(other.y - kind.y, other.x - kind.x))].sort(
    (a, b) => a - b,
  );
  let mid = -name;
  let gap = -1;
  for (let i = 0; i < angles.length; i += 1) {
    const start = angles[i]!;
    const end = i + 1 < angles.length ? angles[i + 1]! : angles[0]! + Math.PI * 2;
    if (end - start > gap) {
      gap = end - start;
      mid = (start + end) / 2;
    }
  }
  return { mid, gap };
};

const loopGeometry = (
  arrow: LensArrow,
  kind: LensKind,
  angle: number,
  scale: number,
  chip: { halfWidth: number; halfHeight: number },
): ArrowGeometry => {
  const at = (radius: number, theta: number): Point => ({
    x: kind.x + Math.cos(theta) * radius,
    y: kind.y + Math.sin(theta) * radius,
  });
  const start = at(kind.r, angle - 0.42);
  const end = at(kind.r, angle + 0.42);
  const c1 = at(kind.r + LOOP_REACH * scale, angle - 0.62);
  const c2 = at(kind.r + LOOP_REACH * scale, angle + 0.62);
  const apex = {
    x: (start.x + 3 * c1.x + 3 * c2.x + end.x) / 8,
    y: (start.y + 3 * c1.y + 3 * c2.y + end.y) / 8,
  };
  const head = MEANING_STROKE[arrow.meaning].head ? arrowhead(end, unit(c2, end)) : null;
  // Out from the loop's apex, clear of it by the chip's own reach that way, then further out,
  // then turned a little either way.
  const apexReach = Math.hypot(apex.x - kind.x, apex.y - kind.y);
  const chipReach = (turn: number) =>
    Math.min(
      chip.halfWidth / Math.max(1e-6, Math.abs(Math.cos(angle + turn))),
      chip.halfHeight / Math.max(1e-6, Math.abs(Math.sin(angle + turn))),
    );
  const spots = (
    [
      [14, 0],
      [30, 0],
      [14, -0.3],
      [14, 0.3],
      [46, 0],
      [30, -0.5],
      [30, 0.5],
    ] as const
  ).map(([out, turn]) => at(apexReach + chipReach(turn) + (out - 10) * scale, angle + turn));
  return { arrow, path: `M ${pt(start)} C ${pt(c1)} ${pt(c2)} ${pt(end)}`, head, label: spots[0]!, spots };
};

/** The point at `t` along the quadratic curve from `start` through `control` to `end`. */
const quadAt = (start: Point, control: Point, end: Point, t: number): Point => {
  const u = 1 - t;
  return {
    x: u * u * start.x + 2 * u * t * control.x + t * t * end.x,
    y: u * u * start.y + 2 * u * t * control.y + t * t * end.y,
  };
};

/** How many points along the curve from `a` through `control` to `b` fall inside a kind other than its ends. */
const curveHits = (a: LensKind, control: Point, b: LensKind, kinds: readonly LensKind[]): number => {
  let hits = 0;
  for (let step = 1; step < 10; step += 1) {
    const at = quadAt(a, control, b, step / 10);
    for (const kind of kinds) {
      if (kind === a || kind === b) continue;
      if (Math.hypot(at.x - kind.x, at.y - kind.y) < kind.r + 8) hits += 1;
    }
  }
  return hits;
};

/** One geometry per arrow of the layout, in the layout's order; loops keep clear of the kinds' names. */
export const arrowGeometry = (
  layout: LensLayout,
  sides: ReadonlyMap<string, NameSide> = kindNameSides(layout),
): ArrowGeometry[] => {
  const kinds = kindsByKey(layout);
  // For loops: each kind's partners, and its loops in order.
  const partners = partnersOf(layout, kinds);
  const loops = new Map<string, LensArrow[]>();
  // For arrows between two kinds: the arrows each unordered pair holds, in order.
  const pairs = new Map<string, LensArrow[]>();
  const pairKey = (a: LensKindRef, b: LensKindRef): string => [refId(a), refId(b)].sort().join("\n");
  for (const arrow of layout.arrows) {
    if (sameRef(arrow.from, arrow.to)) {
      const key = refId(arrow.from);
      loops.set(key, [...(loops.get(key) ?? []), arrow]);
      continue;
    }
    if (!kinds.has(refId(arrow.from)) || !kinds.has(refId(arrow.to))) continue;
    const key = pairKey(arrow.from, arrow.to);
    pairs.set(key, [...(pairs.get(key) ?? []), arrow]);
  }

  const allKinds = Array.from(kinds.values());
  const bends = new Map<string, number>();
  const out: ArrowGeometry[] = [];
  for (const arrow of layout.arrows) {
    const from = kinds.get(refId(arrow.from));
    const to = kinds.get(refId(arrow.to));
    if (!from || !to) continue;

    if (from === to) {
      const own = loops.get(refId(from)) ?? [arrow];
      const index = own.indexOf(arrow);
      const { mid, gap } = freeArc(from, partners.get(refId(from)) ?? [], sides.get(refId(from)) ?? "below");
      const step = Math.min(0.9, (gap * 0.8) / Math.max(1, own.length));
      const half = chipHalfSize(arrow, layout);
      out.push(loopGeometry(arrow, from, mid + (index - (own.length - 1) / 2) * step, layout.scale, half));
      continue;
    }

    // A fixed side for the pair, whichever way this arrow runs, so its arrows fan out evenly, and
    // one bend for all of them, the least that takes them around every other kind.
    const key = pairKey(arrow.from, arrow.to);
    const shared = pairs.get(key) ?? [arrow];
    const [first, second] = [refId(arrow.from), refId(arrow.to)].sort();
    const low = kinds.get(first!)!;
    const high = kinds.get(second!)!;
    const along = unit(low, high);
    const normal = { x: -along.y, y: along.x };
    const controlFor = (offset: number): Point => ({
      x: (low.x + high.x) / 2 + normal.x * offset * 2,
      y: (low.y + high.y) / 2 + normal.y * offset * 2,
    });
    const fan = (index: number) => (index - (shared.length - 1) / 2) * PARALLEL_SPACING * layout.scale;
    let bend = bends.get(key);
    if (bend === undefined) {
      let fewest = Infinity;
      for (const step of BENDS) {
        const offset = step * BEND_STEP * layout.scale;
        const hits = shared.reduce((sum, _, index) => sum + curveHits(low, controlFor(offset + fan(index)), high, allKinds), 0);
        if (hits < fewest) {
          fewest = hits;
          bend = offset;
        }
        if (hits === 0) break;
      }
      bend = bend ?? 0;
      bends.set(key, bend);
    }
    const control = controlFor(bend + fan(shared.indexOf(arrow)));
    const leave = unit(from, control);
    const arrive = unit(control, to);
    const start = { x: from.x + leave.x * from.r, y: from.y + leave.y * from.r };
    const end = { x: to.x - arrive.x * (to.r + 2), y: to.y - arrive.y * (to.r + 2) };
    const onLine = CHIP_TS.map((t) => quadAt(start, control, end, t));
    const spots = [
      ...onLine,
      ...[CHIP_NUDGE, -CHIP_NUDGE].flatMap((nudge) =>
        onLine.map((spot) => ({ x: spot.x + normal.x * nudge, y: spot.y + normal.y * nudge })),
      ),
    ];
    out.push({
      arrow,
      path: `M ${pt(start)} Q ${pt(control)} ${pt(end)}`,
      head: MEANING_STROKE[arrow.meaning].head ? arrowhead(end, arrive) : null,
      label: spots[0]!,
      spots,
    });
  }
  return out;
};

// ---------------------------------------------------------------------------------------------
// Words on the map, and where a Dataset's name goes so it covers none of them.

/** A kind's name, looked up in the layout. */
export const kindNameIn = (layout: LensLayout, ref: LensKindRef): string =>
  layout.datasets.find((dataset) => dataset.sourceId === ref.sourceId)?.kinds.find((kind) => kind.key === ref.key)?.name ??
  ref.key;

const relationName = (relation: string): string => (relation === "" ? LENS_COPY.noRelation : relation);

/** An arrow's chip: "interference 66", or "3 within Part" on a folded loop. */
export const arrowChipText = (arrow: LensArrow, layout: LensLayout): string =>
  arrow.folded !== undefined
    ? fillMessage(LENS_COPY.foldChip, { relations: arrow.folded, kind: kindNameIn(layout, arrow.from) })
    : fillMessage(LENS_COPY.arrowChip, { relation: relationName(arrow.relation), count: arrow.count.toLocaleString("en-US") });

/** A box in the lens, in px. */
export interface LabelBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const boxesOverlap = (a: LabelBox, b: LabelBox): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * Rough text widths, per character, for the fonts the lens uses, so placement needs no layout
 * pass: the Dataset name (11 px, caps, tracked wide) and a chip (11 px mono plus its padding). A
 * kind's name is `KIND_NAME_CHAR`. Generous rather than tight.
 */
const NAME_CHAR = 9.4;
const CHIP_CHAR = 6.8;
/** A chip's height, in px, and the room kept around a circle when placing chips. */
const CHIP_HEIGHT = 22;
const CIRCLE_ROOM = 4;

/** Where a Dataset's name sits when its baseline is at `at` (centred). */
export const datasetNameBox = (name: string, at: Point): LabelBox => {
  const half = (name.length * NAME_CHAR + 8) / 2;
  return { left: at.x - half, right: at.x + half, top: at.y - 12, bottom: at.y + 4 };
};

/** A kind's circle, and its name under (or over) it. */
const kindBoxes = (kind: LensKind, side: NameSide, room = 0): LabelBox[] => {
  const half = Math.min(KIND_NAME_MAX, kind.name.length * KIND_NAME_CHAR + 8) / 2;
  const [top, bottom] = side === "below" ? [kind.y + kind.r + 2, kind.y + kind.r + 26] : [kind.y - kind.r - 26, kind.y - kind.r - 2];
  return [
    { left: kind.x - kind.r - room, right: kind.x + kind.r + room, top: kind.y - kind.r - room, bottom: kind.y + kind.r + room },
    { left: kind.x - half, right: kind.x + half, top, bottom },
  ];
};

const allKindBoxes = (layout: LensLayout, sides: ReadonlyMap<string, NameSide>, room = 0): LabelBox[] =>
  layout.datasets.flatMap((dataset) => dataset.kinds.flatMap((kind) => kindBoxes(kind, sides.get(refId(kind)) ?? "below", room)));

/** How far an arrow's chip reaches from its centre, across and down. */
const chipHalfSize = (arrow: LensArrow, layout: LensLayout): { halfWidth: number; halfHeight: number } => ({
  halfWidth: (arrowChipText(arrow, layout).length * CHIP_CHAR + 20) / 2,
  halfHeight: CHIP_HEIGHT / 2,
});

/** Where an arrow's chip sits when centred at `at`. */
const chipBox = (arrow: LensArrow, layout: LensLayout, at: Point): LabelBox => {
  const { halfWidth, halfHeight } = chipHalfSize(arrow, layout);
  return { left: at.x - halfWidth, right: at.x + halfWidth, top: at.y - halfHeight, bottom: at.y + halfHeight };
};

/** What a Dataset's name must not cover: each kind's circle and the name under it, and every chip shown. */
export const mapLabelBoxes = (
  layout: LensLayout,
  geometry: readonly ArrowGeometry[],
  sides: ReadonlyMap<string, NameSide> = kindNameSides(layout),
): LabelBox[] => [
  ...allKindBoxes(layout, sides),
  ...geometry.filter((entry) => !entry.tucked).map((entry) => chipBox(entry.arrow, layout, entry.label)),
];

const overlapArea = (a: LabelBox, b: LabelBox): number =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
  Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

/**
 * Where each arrow's chip goes: the first of its spots that covers no kind, kind name or chip
 * already placed and lies inside the map. With none clear, the one that covers least, kept inside
 * and tucked (shown only while its arrow is pointed at). Arrows with the most links are placed
 * first, so theirs sit nearest the middle of their lines. Deterministic.
 */
export const placeChips = (
  layout: LensLayout,
  geometry: readonly ArrowGeometry[],
  map: { width: number; height: number },
  sides: ReadonlyMap<string, NameSide> = kindNameSides(layout),
): ArrowGeometry[] => {
  const taken = allKindBoxes(layout, sides, CIRCLE_ROOM);
  const inside = (box: LabelBox) => box.left >= 0 && box.top >= 0 && box.right <= map.width && box.bottom <= map.height;
  const cost = (box: LabelBox) => taken.reduce((sum, other) => sum + overlapArea(box, other), 0);
  return geometry.map((entry) => {
    let best: { at: Point; cost: number } | null = null;
    for (const spot of entry.spots) {
      const box = chipBox(entry.arrow, layout, spot);
      const spent = cost(box) + (inside(box) ? 0 : 1e6);
      if (best === null || spent < best.cost) best = { at: spot, cost: spent };
      if (spent === 0) break;
    }
    const chosen = best?.at ?? entry.label;
    const box = chipBox(entry.arrow, layout, chosen);
    const half = (box.right - box.left) / 2;
    const at = {
      x: Math.min(Math.max(chosen.x, half), Math.max(half, map.width - half)),
      y: Math.min(Math.max(chosen.y, CHIP_HEIGHT / 2), Math.max(CHIP_HEIGHT / 2, map.height - CHIP_HEIGHT / 2)),
    };
    if (best !== null && best.cost > 0) return { ...entry, label: at, tucked: true as const };
    taken.push(chipBox(entry.arrow, layout, at));
    return { ...entry, label: at };
  });
};

/** Nudges tried, in order: straight up first, then up and to the sides, then just below the edge. */
const NUDGES: readonly Point[] = [0, -14, -28, -42, 14].flatMap((dy) =>
  [0, -48, 48, -96, 96, -144, 144].map((dx) => ({ x: dx, y: dy })),
);

/**
 * Where each Dataset's name goes: centred over its kinds, just above its territory's top edge,
 * nudged (in a fixed order) until it covers no kind, kind name, chip or other Dataset name, and
 * kept inside the lens. Deterministic; Datasets are placed in their order.
 */
export const placeTerritoryNames = (
  layout: LensLayout,
  geometry: readonly ArrowGeometry[],
  lens: { width: number; height: number },
  sides: ReadonlyMap<string, NameSide> = kindNameSides(layout),
): Map<string, Point> => {
  const obstacles = mapLabelBoxes(layout, geometry, sides);
  const placed = new Map<string, Point>();
  const pad = TERRITORY_PAD * layout.scale;
  for (const dataset of layout.datasets) {
    if (dataset.kinds.length === 0) continue;
    const width = dataset.name.length * NAME_CHAR + 8;
    const x = dataset.kinds.reduce((sum, kind) => sum + kind.x, 0) / dataset.kinds.length;
    const y = Math.min(...dataset.kinds.map((kind) => kind.y - kind.r - pad)) - 8;
    const keepInside = (point: Point): Point => ({
      x: width > lens.width - 2 * LENS_MARGIN ? lens.width / 2 : Math.min(Math.max(point.x, LENS_MARGIN + width / 2), lens.width - LENS_MARGIN - width / 2),
      y: Math.min(Math.max(point.y, LENS_MARGIN + 12), lens.height - LENS_MARGIN),
    });
    const taken = [...obstacles, ...Array.from(placed.entries(), ([sourceId, at]) =>
      datasetNameBox(layout.datasets.find((other) => other.sourceId === sourceId)!.name, at),
    )];
    const fits = (at: Point) => !taken.some((box) => boxesOverlap(datasetNameBox(dataset.name, at), box));
    const at =
      NUDGES.map((nudge) => keepInside({ x: x + nudge.x, y: y + nudge.y })).find(fits) ?? keepInside({ x, y });
    placed.set(dataset.sourceId, at);
  }
  return placed;
};

// ---------------------------------------------------------------------------------------------
// The whole map.

export interface LensMap {
  layout: LensLayout;
  geometry: ArrowGeometry[];
  /** Where each Dataset's name goes (`placeTerritoryNames`). */
  names: Map<string, Point>;
  /** Where each kind's name goes, by `lensKindKey` (`kindNameSides`). */
  sides: Map<string, NameSide>;
  /** The map's size, in px: the part of the Scene the Blueprint covers. */
  width: number;
  height: number;
}

/**
 * The Blueprint's map (#159): the Scene folded into its kinds and settled across the whole
 * `width` by `height` it is given (`lensLayout`), each kind's name put where no arrow comes in,
 * its arrows drawn, their chips placed clear of each other and the Datasets' names placed last. Pure and deterministic, in the map's own px.
 */
export const lensMap = (
  input: Pick<LensInput, "nodes" | "links" | "datasets" | "screen" | "pins" | "frame" | "width" | "height">,
): LensMap => {
  const layout = lensLayout(input);
  const size = { width: input.width, height: input.height };
  const sides = kindNameSides(layout);
  const geometry = placeChips(layout, arrowGeometry(layout, sides), size, sides);
  return { layout, geometry, names: placeTerritoryNames(layout, geometry, size, sides), sides, ...size };
};
