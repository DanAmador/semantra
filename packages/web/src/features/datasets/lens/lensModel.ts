import type { MappingReadings, RelationCharacter } from "@semantra/core";

import { LENS_COPY } from "./lensCopy";
import type { LensFocus } from "./lensStore";

/**
 * The Blueprint's layout (#159): the Scene folded into its kinds, laid out across the part of the
 * Scene the Blueprint covers, in its own px. Pure over its input and deterministic (same input,
 * same layout); `lensScene.ts` reads the input off the Scene and `BlueprintLens` draws the result.
 * Nothing here moves a node or touches a Query.
 */

/** A box in px, in the lens's own coordinates. */
export interface LensRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LensInput {
  nodes: readonly { id: string; sourceId: string; kind: string }[];
  /** The Scene's links; `key` is the link's edge key in the graph, for the Scene preview. */
  links: readonly { source: string; target: string; relation: string; key?: string }[];
  datasets: readonly {
    sourceId: string;
    name: string;
    tone: string;
    meanings: Readonly<Record<string, RelationCharacter>>;
  }[];
  /**
   * Where each node is on screen now, when known. The map starts from the arrangement of its
   * kinds' centroids, scaled as a whole to fill its frame (`fitArrangement`), then settles it.
   */
  screen?: ReadonlyMap<string, { x: number; y: number }>;
  width: number;
  height: number;
  /** The part of the `width` by `height` map the kinds must fit in; all of it when absent. */
  frame?: LensRect;
  /**
   * The kinds the reader has moved, by `lensKindKey`, where they were put (in the map's px). Each
   * stays there; the others settle around it.
   */
  pins?: ReadonlyMap<string, { x: number; y: number }>;
}

export interface LensKind {
  sourceId: string;
  /** The kind as the Scene's nodes carry it; "" for nodes with none. */
  key: string;
  /** The kind in words. */
  name: string;
  count: number;
  x: number;
  y: number;
  r: number;
}

/** A kind of one Dataset. */
export interface LensKindRef {
  sourceId: string;
  key: string;
}

export interface LensArrow {
  id: string;
  relation: string;
  from: LensKindRef;
  to: LensKindRef;
  count: number;
  meaning: RelationCharacter;
  /** Set on the one loop that stands for more than two relations from a kind to itself. */
  folded?: number;
  /** On that loop: the relations it stands for, most links first. */
  folds?: readonly LensArrow[];
}

export interface LensLayout {
  datasets: { sourceId: string; name: string; tone: string; kinds: LensKind[] }[];
  arrows: LensArrow[];
  /**
   * How much the map was scaled down to fit its frame (1: not at all). Territory pads and loops
   * are drawn at this scale too, so the picture shrinks as a whole.
   */
  scale: number;
  /** The frame the map was laid out in, inset by the margin. */
  frame: LensRect;
}

/** Space kept clear between the frame's edges and the map, in px. */
export const LENS_MARGIN = 16;
/** How far a Dataset's territory reaches past each of its circles, in px, before scaling. */
export const TERRITORY_PAD = 28;
/**
 * Rough width of one character of a kind's name (17 px serif), so the layout keeps room for it
 * without a layout pass. Generous rather than tight.
 */
export const KIND_NAME_CHAR = 8.4;
/** A kind's name is cut off past this width, in px. */
export const KIND_NAME_MAX = 192;
const MIN_RADIUS = 12;
const RADIUS_SPAN = 28;
/**
 * Room kept between two circles, for the arrows between them and their chips ("interference 29"),
 * and for the kind names under the circles, in px.
 */
const KIND_GAP = 120;
/** Extra room between two Datasets' territories, in px. */
const TERRITORY_GAP = 24;
/** How far a kind's loops and their chips reach past its circle, in px. */
const LOOP_EXTENT = 70;
/** Room kept above a territory for its Dataset's name, in px. */
const NAME_ROOM = 26;
/** Room kept under a circle for its kind's name, in px. */
const KIND_NAME_ROOM = 26;
/**
 * The map never shrinks below half size: at that scale the smallest circle is still drawn at the
 * minimum radius without touching its neighbours.
 */
const MIN_SCALE = 0.5;
/** No circle is drawn smaller than this, so it stays a button a finger can press. */
const MIN_DRAWN_RADIUS = 12;
/** More relations than this from a kind to itself fold into one loop. */
const MAX_SELF_LOOPS = 2;
/** Spreads circles that sit on one spot in a fixed, even set of directions. */
const GOLDEN_ANGLE = 2.399963229728653;

// The auto-layout's forces (`settle`). Spacing is a share of the room each kind has in the frame;
// two kinds further apart than `RANGE` spacings don't push each other at all.
const SETTLE_ROUNDS = 240;
const SPACING = 0.8;
const RANGE = 1.5;
/** How strongly each kind is held to where the Scene's arrangement put it. */
const ANCHOR = 0.6;
/** Two Datasets push apart harder than two kinds of one Dataset. */
const APART = 1.6;
const OVERLAP_PASSES = 60;

// ---------------------------------------------------------------------------------------------
// Arrow ids: named constructors and one reader, never string surgery (AGENTS.md rule 10). JSON,
// so a relation or a kind with any character in its name round-trips.

/** The id of the arrow for one relation from one kind to another. */
export const lensArrowId = (relation: string, from: LensKindRef, to: LensKindRef): string =>
  JSON.stringify(["relation", relation, from.sourceId, from.key, to.sourceId, to.key]);

/** The id of the one loop that folds a kind's relations to itself. */
export const lensFoldId = (kind: LensKindRef): string => JSON.stringify(["fold", kind.sourceId, kind.key]);

/** One kind of one Dataset as one string: the key of a moved kind (`LensInput.pins`) and of its nodes (`lensMembers`). */
export const lensKindKey = (ref: LensKindRef): string => JSON.stringify([ref.sourceId, ref.key]);

export type LensArrowKey =
  | { type: "relation"; relation: string; from: LensKindRef; to: LensKindRef }
  | { type: "fold"; kind: LensKindRef };

/** What an arrow id names, or null when `id` is not one. */
export const readLensArrowId = (id: string): LensArrowKey | null => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(id);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || !parsed.every((part) => typeof part === "string")) return null;
  const [tag, ...rest] = parsed;
  if (tag === "relation" && rest.length === 5) {
    const [relation, fromSource, fromKey, toSource, toKey] = rest as [string, string, string, string, string];
    return {
      type: "relation",
      relation,
      from: { sourceId: fromSource, key: fromKey },
      to: { sourceId: toSource, key: toKey },
    };
  }
  if (tag === "fold" && rest.length === 2) {
    const [sourceId, key] = rest as [string, string];
    return { type: "fold", kind: { sourceId, key } };
  }
  return null;
};

// ---------------------------------------------------------------------------------------------

/** Code-point order: the same everywhere, unlike a locale compare. */
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const refId = lensKindKey;

const sameRef = (a: LensKindRef, b: LensKindRef): boolean => a.sourceId === b.sourceId && a.key === b.key;

const kindName = (key: string): string => (key === "" ? LENS_COPY.noKind : key);

const radiusFor = (count: number, maxCount: number): number => MIN_RADIUS + RADIUS_SPAN * Math.sqrt(count / maxCount);

/** The mean screen position of the nodes that have one, or null when none has. */
const centroid = (
  nodeIds: readonly string[],
  screen: ReadonlyMap<string, { x: number; y: number }> | undefined,
): { x: number; y: number } | null => {
  if (!screen) return null;
  let x = 0;
  let y = 0;
  let seen = 0;
  for (const id of nodeIds) {
    const at = screen.get(id);
    if (!at) continue;
    x += at.x;
    y += at.y;
    seen += 1;
  }
  return seen === 0 ? null : { x: x / seen, y: y / seen };
};

/**
 * The kinds' arrangement on screen, fitted into the frame: scaled as a whole (never stretched one
 * way) to span as much of it as it can, less room around for the largest circle's territory and
 * above for the Dataset names, and centred there. Where the auto-layout starts from, so the map
 * keeps the Scene's shape at its own size.
 */
const fitArrangement = (
  points: readonly { x: number; y: number }[],
  frame: LensRect,
): ((point: { x: number; y: number }) => { x: number; y: number }) => {
  const reach = MIN_RADIUS + RADIUS_SPAN + TERRITORY_PAD;
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const factorFor = (span: number, room: number) => (span > 1e-6 ? Math.max(0, room) / span : Infinity);
  const factor = Math.min(
    factorFor(maxX - minX, frame.width - 2 * reach),
    factorFor(maxY - minY, frame.height - 2 * reach - NAME_ROOM),
  );
  const scale = Number.isFinite(factor) ? factor : 0;
  const from = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  const to = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 + NAME_ROOM / 2 };
  return (point) => ({ x: to.x + (point.x - from.x) * scale, y: to.y + (point.y - from.y) * scale });
};

/**
 * With no screen positions: the Datasets side by side across the frame, each in a column as wide
 * as its share of the kinds, its kinds in a small grid centred in that column.
 */
const packedPosition = (
  column: { start: number; share: number },
  index: number,
  kindCount: number,
  frame: LensRect,
): { x: number; y: number } => {
  const columnWidth = frame.width * column.share;
  const perRow = Math.ceil(Math.sqrt(kindCount));
  const rows = Math.ceil(kindCount / perRow);
  const cellWidth = columnWidth / perRow;
  const cellHeight = Math.min(cellWidth, Math.max(0, frame.height) / rows);
  const row = Math.floor(index / perRow);
  return {
    x: frame.x + frame.width * column.start + cellWidth * ((index % perRow) + 0.5),
    y: frame.y + frame.height / 2 + (row - (rows - 1) / 2) * cellHeight,
  };
};

/** A unit vector from `a` to `b`, or a fixed direction (by `seed`) when they sit on one spot. */
const direction = (a: { x: number; y: number }, b: { x: number; y: number }, seed: number) => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const distance = Math.hypot(dx, dy);
  return distance > 1e-6
    ? { x: dx / distance, y: dy / distance, distance }
    : { x: Math.cos(GOLDEN_ANGLE * seed), y: Math.sin(GOLDEN_ANGLE * seed), distance: 0 };
};

// ---------------------------------------------------------------------------------------------
// The auto-layout: a fixed number of rounds of a force layout, so the same input always settles
// the same way.

/** One kind as the auto-layout moves it. */
interface Body {
  kind: LensKind;
  /** Its Dataset's index: kinds of one Dataset stay a territory. */
  group: number;
  /** Where the Scene's arrangement (or the reader) put it. */
  seed: { x: number; y: number };
  /** Moved by the reader: it stays where it was put. */
  fixed: boolean;
  /** How much room it keeps around its centre: its circle, half the gap, and its name. */
  reach: number;
  /** Where its centre may go, so its territory, name and loops stay inside the frame. */
  bounds: { left: number; right: number; top: number; bottom: number };
}

/** How far a kind's name reaches either side of its centre. */
const nameHalfWidth = (name: string): number => Math.min(KIND_NAME_MAX, name.length * KIND_NAME_CHAR + 8) / 2;

/** The room a kind keeps around its centre, at `scale`. */
const reachOf = (kind: LensKind, scale: number): number =>
  Math.max(kind.r + (KIND_GAP * scale) / 2, nameHalfWidth(kind.name) + 12);

const boundsOf = (kind: LensKind, looped: boolean, frame: LensRect, scale: number): Body["bounds"] => {
  const pad = TERRITORY_PAD * scale;
  const loop = looped ? LOOP_EXTENT * scale : 0;
  const side = kind.r + Math.max(pad, nameHalfWidth(kind.name) - kind.r, loop);
  const above = kind.r + Math.max(pad, loop) + NAME_ROOM;
  const below = kind.r + Math.max(pad, KIND_NAME_ROOM, loop);
  const span = (low: number, high: number): [number, number] => (low <= high ? [low, high] : [(low + high) / 2, (low + high) / 2]);
  const [left, right] = span(frame.x + side, frame.x + frame.width - side);
  const [top, bottom] = span(frame.y + above, frame.y + frame.height - below);
  return { left, right, top, bottom };
};

const keepInside = (body: Body): void => {
  body.kind.x = Math.min(body.bounds.right, Math.max(body.bounds.left, body.kind.x));
  body.kind.y = Math.min(body.bounds.bottom, Math.max(body.bounds.top, body.kind.y));
};

/** The least distance two kinds keep between their centres. */
const apartBy = (a: Body, b: Body, scale: number): number =>
  a.reach + b.reach + (a.group === b.group ? 0 : TERRITORY_GAP * scale);

/** Pushes every overlapping pair apart once (a moved kind never moves); whether any moved. */
const separate = (bodies: readonly Body[], scale: number): boolean => {
  let moved = false;
  for (let i = 0; i < bodies.length; i += 1) {
    for (let j = i + 1; j < bodies.length; j += 1) {
      const a = bodies[i];
      const b = bodies[j];
      if (a.fixed && b.fixed) continue;
      const min = apartBy(a, b, scale);
      const along = direction(a.kind, b.kind, i + j + 1);
      if (along.distance >= min - 1e-6) continue;
      const overlap = min - along.distance;
      const [shareA, shareB] = a.fixed ? [0, 1] : b.fixed ? [1, 0] : [0.5, 0.5];
      a.kind.x -= along.x * overlap * shareA;
      a.kind.y -= along.y * overlap * shareA;
      b.kind.x += along.x * overlap * shareB;
      b.kind.y += along.y * overlap * shareB;
      keepInside(a);
      keepInside(b);
      moved = true;
    }
  }
  return moved;
};

/**
 * Settles the kinds across the frame: kinds closer than the room they each have push apart (two
 * Datasets harder), and each kind is held to its seed, so a crowd spreads into the free room
 * around it while kinds with room stay where the Scene's arrangement put them. A cooling step
 * size, then overlaps resolved, every round; a moved kind stays where it was put.
 */
const settle = (bodies: readonly Body[], frame: LensRect, scale: number) => {
  const count = bodies.length;
  if (count === 0) return;
  for (const body of bodies) keepInside(body);
  const spacing = Math.max(1, Math.sqrt((frame.width * frame.height) / count) * SPACING);
  const range = spacing * RANGE;
  const start = Math.max(frame.width, frame.height) / 8;
  const dx = new Float64Array(count);
  const dy = new Float64Array(count);
  for (let round = 0; round < SETTLE_ROUNDS; round += 1) {
    dx.fill(0);
    dy.fill(0);
    for (let i = 0; i < count; i += 1) {
      for (let j = i + 1; j < count; j += 1) {
        const a = bodies[i];
        const b = bodies[j];
        const along = direction(a.kind, b.kind, i + j + 1);
        if (along.distance >= range) continue;
        const distance = Math.max(along.distance, 1);
        const push = ((spacing * spacing) / distance) * (1 - distance / range) * (a.group === b.group ? 1 : APART);
        dx[i] -= along.x * push;
        dy[i] -= along.y * push;
        dx[j] += along.x * push;
        dy[j] += along.y * push;
      }
    }
    const heat = start * (1 - round / SETTLE_ROUNDS);
    for (let i = 0; i < count; i += 1) {
      const body = bodies[i];
      if (body.fixed) continue;
      const fx = dx[i] + (body.seed.x - body.kind.x) * ANCHOR;
      const fy = dy[i] + (body.seed.y - body.kind.y) * ANCHOR;
      const length = Math.hypot(fx, fy);
      if (length > 1e-9) {
        const step = Math.min(length, heat);
        body.kind.x += (fx / length) * step;
        body.kind.y += (fy / length) * step;
      }
      keepInside(body);
    }
    separate(bodies, scale);
  }
  for (let pass = 0; pass < OVERLAP_PASSES; pass += 1) if (!separate(bodies, scale)) return;
};

/** The room one arrow's chip takes on the map, with some air around it, in square px. */
const CHIP_AREA = 6000;

/**
 * How much the map is scaled down so it fits the frame: the room its kinds keep, as squares, and
 * its chips take, against the frame's area. Never up, never below half size.
 */
const scaleFor = (kinds: readonly LensKind[], arrows: number, frame: LensRect): number => {
  if (kinds.length === 0) return 1;
  const need = kinds.reduce((sum, kind) => sum + (2 * reachOf(kind, 1)) ** 2, 0) + arrows * CHIP_AREA;
  return Math.max(MIN_SCALE, Math.min(1, Math.sqrt((frame.width * frame.height) / need)));
};

// ---------------------------------------------------------------------------------------------

const isUndirected = (meaning: RelationCharacter): boolean => meaning === "similarity" || meaning === "unknown";

const meaningIn = (
  meanings: Readonly<Record<string, RelationCharacter>> | undefined,
  relation: string,
): RelationCharacter | undefined =>
  meanings && Object.prototype.hasOwnProperty.call(meanings, relation) ? meanings[relation] : undefined;

type MutableArrow = Omit<LensArrow, "count"> & { count: number };

/** Most links first, then by id, so the order never depends on the order links came in. */
const byCountThenId = (a: LensArrow, b: LensArrow): number => b.count - a.count || compareText(a.id, b.id);

const insetFrame = (input: LensInput): LensRect => {
  const frame = input.frame ?? { x: 0, y: 0, width: input.width, height: input.height };
  return {
    x: frame.x + LENS_MARGIN,
    y: frame.y + LENS_MARGIN,
    width: Math.max(0, frame.width - 2 * LENS_MARGIN),
    height: Math.max(0, frame.height - 2 * LENS_MARGIN),
  };
};

type LensInputGraph = Pick<LensInput, "nodes" | "links" | "datasets">;

/** Each node's kind, and each kind's nodes. A node of a Dataset the lens doesn't know is left out. */
const readKinds = (input: LensInputGraph) => {
  const datasetOrder = new Map(input.datasets.map((dataset, index) => [dataset.sourceId, index] as const));
  const kindOfNode = new Map<string, LensKindRef>();
  const nodesOfKind = new Map<string, { ref: LensKindRef; nodeIds: string[] }>();
  // Each kind's entry by Dataset and kind, so a node finds it without building its key, and every
  // node of a kind shares the kind's one ref (`arrowsFor` caches arrow ids by ref).
  const entryOf = new Map<string, Map<string, { ref: LensKindRef; nodeIds: string[] }>>();
  for (const node of input.nodes) {
    if (!datasetOrder.has(node.sourceId) || kindOfNode.has(node.id)) continue;
    let ofDataset = entryOf.get(node.sourceId);
    if (!ofDataset) entryOf.set(node.sourceId, (ofDataset = new Map<string, { ref: LensKindRef; nodeIds: string[] }>()));
    let entry = ofDataset.get(node.kind);
    if (!entry) {
      entry = { ref: { sourceId: node.sourceId, key: node.kind }, nodeIds: [] };
      ofDataset.set(node.kind, entry);
      nodesOfKind.set(refId(entry.ref), entry);
    }
    entry.nodeIds.push(node.id);
    kindOfNode.set(node.id, entry.ref);
  }
  return { datasetOrder, kindOfNode, nodesOfKind };
};

/**
 * One arrow per relation and pair of kinds, with more than two loops on a kind folded into one,
 * and the links (by index in `input.links`) each arrow and each fold stands for.
 */
const arrowsFor = (
  input: LensInputGraph,
  kindOfNode: ReadonlyMap<string, LensKindRef>,
  datasetOrder: ReadonlyMap<string, number>,
): { arrows: LensArrow[]; linksOf: Map<string, number[]> } => {
  const datasetOf = new Map(input.datasets.map((dataset) => [dataset.sourceId, dataset] as const));
  // A relation without a direction (is like, links) puts its two kinds in a fixed order, so A to
  // B and B to A are one arrow.
  const orderOf = (ref: LensKindRef) => datasetOrder.get(ref.sourceId) ?? 0;
  const compareRef = (a: LensKindRef, b: LensKindRef) => orderOf(a) - orderOf(b) || compareText(a.key, b.key);
  const arrows = new Map<string, MutableArrow>();
  const linksOf = new Map<string, number[]>();
  // Arrow ids by their two kinds' refs (one per kind, `readKinds`) and relation: built once per
  // arrow rather than once per link.
  const ids = new Map<LensKindRef, Map<LensKindRef, Map<string, string>>>();
  const arrowIdOf = (relation: string, from: LensKindRef, to: LensKindRef): string => {
    let fromIds = ids.get(from);
    if (!fromIds) ids.set(from, (fromIds = new Map<LensKindRef, Map<string, string>>()));
    let pairIds = fromIds.get(to);
    if (!pairIds) fromIds.set(to, (pairIds = new Map<string, string>()));
    let id = pairIds.get(relation);
    if (id === undefined) pairIds.set(relation, (id = lensArrowId(relation, from, to)));
    return id;
  };
  input.links.forEach((link, index) => {
    let from = kindOfNode.get(link.source);
    let to = kindOfNode.get(link.target);
    if (!from || !to) return;
    const meaning =
      meaningIn(datasetOf.get(from.sourceId)?.meanings, link.relation) ??
      meaningIn(datasetOf.get(to.sourceId)?.meanings, link.relation) ??
      "unknown";
    if (isUndirected(meaning) && compareRef(to, from) < 0) [from, to] = [to, from];
    const id = arrowIdOf(link.relation, from, to);
    const arrow = arrows.get(id);
    if (arrow) {
      arrow.count += 1;
      // Appended in place: copying the list per link made a big relation quadratic (96k links, seconds).
      linksOf.get(id)!.push(index);
    } else {
      arrows.set(id, { id, relation: link.relation, from, to, count: 1, meaning });
      linksOf.set(id, [index]);
    }
  });

  const selfLoops = new Map<string, LensArrow[]>();
  for (const arrow of arrows.values()) {
    if (!sameRef(arrow.from, arrow.to)) continue;
    const id = refId(arrow.from);
    const loops = selfLoops.get(id);
    if (loops) loops.push(arrow);
    else selfLoops.set(id, [arrow]);
  }
  const out: LensArrow[] = [];
  for (const arrow of arrows.values()) {
    const loops = sameRef(arrow.from, arrow.to) ? selfLoops.get(refId(arrow.from)) : undefined;
    if (!loops || loops.length <= MAX_SELF_LOOPS) out.push(arrow);
  }
  for (const loops of selfLoops.values()) {
    if (loops.length <= MAX_SELF_LOOPS) continue;
    const folds = [...loops].sort(byCountThenId);
    const kind = folds[0].from;
    const meanings = new Set(folds.map((arrow) => arrow.meaning));
    const id = lensFoldId(kind);
    out.push({
      id,
      relation: "",
      from: kind,
      to: kind,
      count: folds.reduce((sum, arrow) => sum + arrow.count, 0),
      meaning: meanings.size === 1 ? folds[0].meaning : "unknown",
      folded: folds.length,
      folds,
    });
    linksOf.set(
      id,
      folds.flatMap((arrow) => linksOf.get(arrow.id) ?? []),
    );
  }
  return { arrows: out.sort(byCountThenId), linksOf };
};

/**
 * `readKinds` and `arrowsFor` for a Scene, read once: the Blueprint lays out and lists the members
 * of the same Scene (`lensLayout`, `lensMembers`), and each pass walks every node and link (35k
 * and 96k in a monorepo's Graphify file). Kept per `links` array, checked against its `nodes` and
 * `datasets`; the Scene's input is rebuilt, new arrays and all, whenever the Scene changes.
 */
const readCache = new WeakMap<
  object,
  {
    nodes: LensInputGraph["nodes"];
    datasets: LensInputGraph["datasets"];
    kinds: ReturnType<typeof readKinds>;
    arrows: ReturnType<typeof arrowsFor>;
  }
>();
const readGraph = (input: LensInputGraph) => {
  const cached = readCache.get(input.links);
  if (cached && cached.nodes === input.nodes && cached.datasets === input.datasets) return cached;
  const kinds = readKinds(input);
  const read = { nodes: input.nodes, datasets: input.datasets, kinds, arrows: arrowsFor(input, kinds.kindOfNode, kinds.datasetOrder) };
  readCache.set(input.links, read);
  return read;
};

export const lensLayout = (input: LensInput): LensLayout => {
  const frame = insetFrame(input);
  const wholeMap = insetFrame({ ...input, frame: undefined });
  const read = readGraph(input);
  const { nodesOfKind } = read.kinds;
  const maxCount = Math.max(1, ...Array.from(nodesOfKind.values(), (entry) => entry.nodeIds.length));

  const shown = input.datasets
    .map((dataset) => ({
      dataset,
      entries: Array.from(nodesOfKind.values())
        .filter((entry) => entry.ref.sourceId === dataset.sourceId)
        .sort((a, b) => b.nodeIds.length - a.nodeIds.length || compareText(a.ref.key, b.ref.key)),
    }))
    .filter(({ entries }) => entries.length > 0);

  // Each kind starts at the centroid of its nodes on screen where known, the arrangement fitted
  // to the frame; a kind the reader moved starts (and stays) where it was put.
  const centroids = new Map<string, { x: number; y: number }>();
  for (const { entries } of shown) {
    for (const { ref, nodeIds } of entries) {
      const at = centroid(nodeIds, input.screen);
      if (at) centroids.set(refId(ref), at);
    }
  }
  const fitted = fitArrangement(Array.from(centroids.values()), frame);

  const totalKinds = shown.reduce((sum, { entries }) => sum + entries.length, 0);
  let columnStart = 0;
  const columns = shown.map(({ entries }) => {
    const column = { start: columnStart, share: entries.length / totalKinds };
    columnStart += column.share;
    return column;
  });

  const datasets = shown.map(({ dataset, entries }, column) => ({
    sourceId: dataset.sourceId,
    name: dataset.name,
    tone: dataset.tone,
    kinds: entries.map(({ ref, nodeIds }, index): LensKind => {
      const seen = centroids.get(refId(ref));
      const at = seen ? fitted(seen) : packedPosition(columns[column], index, entries.length, frame);
      return {
        sourceId: ref.sourceId,
        key: ref.key,
        name: kindName(ref.key),
        count: nodeIds.length,
        x: at.x,
        y: at.y,
        r: radiusFor(nodeIds.length, maxCount),
      };
    }),
  }));

  const { arrows } = read.arrows;
  const allKinds = datasets.flatMap((dataset) => dataset.kinds);
  const scale = scaleFor(allKinds, arrows.length, frame);
  for (const kind of allKinds) kind.r = Math.max(MIN_DRAWN_RADIUS, kind.r * scale);

  const looped = new Set<string>();
  for (const arrow of arrows) if (sameRef(arrow.from, arrow.to)) looped.add(refId(arrow.from));

  const bodies: Body[] = datasets.flatMap((dataset, group) =>
    dataset.kinds.map((kind): Body => {
      const pin = input.pins?.get(refId(kind));
      if (pin) {
        kind.x = pin.x;
        kind.y = pin.y;
      }
      return {
        kind,
        group,
        seed: { x: kind.x, y: kind.y },
        fixed: pin !== undefined,
        reach: reachOf(kind, scale),
        // A kind the reader moved may go anywhere on the map; the rest are laid out in the frame.
        bounds: boundsOf(kind, looped.has(refId(kind)), pin ? wholeMap : frame, scale),
      };
    }),
  );
  settle(bodies, frame, scale);

  return { datasets, arrows, scale, frame };
};

// ---------------------------------------------------------------------------------------------
// What each kind and arrow stands for in the Scene, for the Scene preview.

export interface LensMembers {
  /** Each kind's nodes, by `lensKindKey`. */
  kinds: Map<string, string[]>;
  /**
   * Each arrow's links (their edge keys, where the Scene gave them) and the nodes at their ends,
   * by arrow id: a fold's are all of its relations', and each relation in it has its own entry.
   */
  arrows: Map<string, { nodeIds: string[]; linkKeys: string[] }>;
}

/** The Scene's nodes and links behind each kind and arrow the layout of `input` draws. */
export const lensMembers = (input: LensInputGraph): LensMembers => {
  const read = readGraph(input);
  const { nodesOfKind } = read.kinds;
  const { linksOf } = read.arrows;
  const kinds = new Map(Array.from(nodesOfKind, ([id, entry]) => [id, entry.nodeIds] as const));
  const arrows = new Map<string, { nodeIds: string[]; linkKeys: string[] }>();
  for (const [id, indices] of linksOf) {
    const nodeIds = new Set<string>();
    const linkKeys: string[] = [];
    for (const at of indices) {
      const link = input.links[at];
      nodeIds.add(link.source);
      nodeIds.add(link.target);
      if (link.key !== undefined) linkKeys.push(link.key);
    }
    arrows.set(id, { nodeIds: [...nodeIds], linkKeys });
  }
  return { kinds, arrows };
};

/** What pointing at a kind or an arrow lights on the map: those kinds and arrows, by `lensKindKey` and arrow id. */
export interface LensEmphasis {
  kinds: ReadonlySet<string>;
  arrows: ReadonlySet<string>;
}

/**
 * What `target` lights, or null when it names nothing on the map: a kind lights itself, its
 * arrows and the kinds at their other ends; an arrow (or a relation folded into it) lights itself
 * and its two kinds. The rest of the map is dimmed around it.
 */
export const lensEmphasis = (layout: LensLayout, target: LensFocus | null): LensEmphasis | null => {
  if (!target) return null;
  if (target.type === "kind") {
    const found = layout.datasets.some(
      (dataset) => dataset.sourceId === target.sourceId && dataset.kinds.some((kind) => kind.key === target.key),
    );
    if (!found) return null;
    const self = lensKindKey({ sourceId: target.sourceId, key: target.key });
    const kinds = new Set([self]);
    const arrows = new Set<string>();
    for (const arrow of layout.arrows) {
      const [from, to] = [lensKindKey(arrow.from), lensKindKey(arrow.to)];
      if (from !== self && to !== self) continue;
      arrows.add(arrow.id);
      kinds.add(from);
      kinds.add(to);
    }
    return { kinds, arrows };
  }
  const arrow = layout.arrows.find(
    (candidate) => candidate.id === target.key || (candidate.folds ?? []).some((inner) => inner.id === target.key),
  );
  return arrow ? { kinds: new Set([lensKindKey(arrow.from), lensKindKey(arrow.to)]), arrows: new Set([arrow.id]) } : null;
};

// ---------------------------------------------------------------------------------------------
// What the dock is open on, after the Scene changed under it.

export type ResolvedLensFocus =
  | { type: "kind"; focus: LensFocus; kind: LensKind }
  | { type: "relation"; focus: LensFocus; arrow: LensArrow };

const samePair = (a: LensArrow, from: LensKindRef, to: LensKindRef): boolean =>
  (sameRef(a.from, from) && sameRef(a.to, to)) || (sameRef(a.from, to) && sameRef(a.to, from));

/**
 * The kind or arrow `focus` names in `layout`, with the focus that names it now. A re-read can
 * give an arrow a new id without it going anywhere: a meaning without a direction puts its two
 * kinds in a fixed order, so changing a relation to or from contains can swap its ends. The
 * same relation between the same two kinds (or the same fold) is then still the one the dock is
 * on. Null when it is really gone.
 */
export const resolveLensFocus = (layout: LensLayout, focus: LensFocus): ResolvedLensFocus | null => {
  if (focus.type === "kind") {
    const kind = layout.datasets
      .find((dataset) => dataset.sourceId === focus.sourceId)
      ?.kinds.find((candidate) => candidate.key === focus.key);
    return kind ? { type: "kind", focus, kind } : null;
  }
  const all = layout.arrows.flatMap((arrow) => [arrow, ...(arrow.folds ?? [])]);
  const key = readLensArrowId(focus.key);
  const arrow =
    all.find((candidate) => candidate.id === focus.key) ??
    (key?.type === "relation"
      ? all.find((candidate) => candidate.folded === undefined && candidate.relation === key.relation && samePair(candidate, key.from, key.to))
      : undefined);
  if (!arrow) return null;
  return {
    type: "relation",
    focus: { sourceId: arrow.from.sourceId, type: "relation", key: arrow.id },
    arrow,
  };
};

// ---------------------------------------------------------------------------------------------
// What the dock is open on, after a correction renamed it.

/** The renames a Dataset's corrections make (`Mapping.readings`): kinds and relations named as the files name them. */
export type LensRenames = Pick<MappingReadings, "kinds" | "relations">;

/** A name the Scene shows under `before`'s renames, as the Scene shows it under `after`'s. */
const renamedName = (
  shown: string,
  before: readonly { name: string; rename?: string }[],
  after: readonly { name: string; rename?: string }[],
): string => {
  const files = before.find((reading) => reading.rename === shown)?.name ?? shown;
  return after.find((reading) => reading.name === files)?.rename ?? files;
};

const kindReadings = (renames: LensRenames) => renames.kinds.map((reading) => ({ name: reading.kind, rename: reading.rename }));
const relationReadings = (renames: LensRenames) =>
  renames.relations.map((reading) => ({ name: reading.relation, rename: reading.rename }));

/**
 * `focus` once its Dataset's renames went from `before` to `after` (a correction re-read it): the
 * kinds and relation it names, in the names the Scene shows them under now. The Scene names a kind
 * or relation by its rename, else the files' own name, so a renamed kind's key changes while it
 * stays the same kind. The same `focus` back when nothing it names was renamed.
 */
export const followRenames = (focus: LensFocus, before: LensRenames | undefined, after: LensRenames | undefined): LensFocus => {
  if (!before || !after || before === after) return focus;
  const kinds = [kindReadings(before), kindReadings(after)] as const;
  const kind = (ref: LensKindRef): LensKindRef =>
    ref.sourceId === focus.sourceId ? { sourceId: ref.sourceId, key: renamedName(ref.key, ...kinds) } : ref;
  let key = focus.key;
  if (focus.type === "kind") key = renamedName(focus.key, ...kinds);
  else {
    const arrow = readLensArrowId(focus.key);
    if (arrow?.type === "fold") key = lensFoldId(kind(arrow.kind));
    else if (arrow?.type === "relation") {
      const relation = renamedName(arrow.relation, relationReadings(before), relationReadings(after));
      key = lensArrowId(relation, kind(arrow.from), kind(arrow.to));
    }
  }
  return key === focus.key ? focus : { ...focus, key };
};
