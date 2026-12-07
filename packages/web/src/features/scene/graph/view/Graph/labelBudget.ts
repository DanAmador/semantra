/**
 * The label budget (#112, audit H4): which of the labels the Queries ask for are drawn. Pure:
 * candidates in, the ids to draw out. `LabelInjector` measures the candidates on camera rest
 * and draws the result; `labelStore` keeps every label the derivation asked for, untouched.
 *
 * This reverses the Jul 24 exhaustive-labels policy (owner charting ruling on #96): turning
 * labels on for a few hundred nodes used to give a wall of text.
 *
 * - Pinned labels always show and never count against the budget: the hovered node, the
 *   selection, a path (`labelRankInputs.ts` says which).
 * - The rest are ranked by Hierarchy depth when there is one (shallower first), then by the
 *   number of links (more first), then by id, so the same scene always picks the same labels.
 * - Only labels on screen compete, and a label never sits on a higher-ranked one: it waits, and
 *   the next one down takes its slot, until the budget is spent.
 * - Hysteresis (the Jul 24 label-flicker lesson, as the territory names do it): a label already
 *   shown goes first while it ranks within the budget plus a margin, so a newcomer that edges
 *   past it neither pushes it out nor covers it, and it keeps its place a little past the
 *   screen's edge.
 * - Role and zoom (semantra/obsidian-demo/149): zoomed out only Hubs compete; each zoom step
 *   admits the next role down (`ROLE_ZOOM`). A shown label keeps its role's place a little below
 *   its step. A few lower-role labels, picked by a hash of their ids, compete anyway after the rest
 *   (`LABEL_SERENDIPITY`): the same few at every zoom and on every frame.
 */

import {
  LABEL_FONT_SIZE,
  LABEL_GLYPH_WIDTH,
  LABEL_LINE_HEIGHT,
  LABEL_MAX_TEXT_WIDTH,
  LABEL_PADDING_X,
  LABEL_PADDING_Y,
} from "./labelStyle";

import { hash01 } from "@/features/scene/graph/simulation/lib/deterministicSeed";


/** Where a candidate's label would sit on screen. */
export type LabelSpot =
  /** The label's box, in CSS pixels from the canvas's top-left corner. */
  | { kind: "box"; x0: number; y0: number; x1: number; y1: number }
  /** Its node is behind the camera. */
  | { kind: "behind" }
  /** Its node has no position yet (its first frame): ranked after every placed label. */
  | { kind: "pending" };

export interface LabelCandidate {
  /** The node's id. */
  id: string;
  /** Hierarchy depth, the root at 0; null when the Scene has no Hierarchy or the node is outside it. */
  depth: number | null;
  /** The node's links. */
  degree: number;
  /** Always shown, outside the budget. */
  pinned: boolean;
  spot: LabelSpot;
  /**
   * Its node's role, Hub 5 down to Unlinked 1 (`graph-facts/role.ts`). Null or absent: no role,
   * shown at every zoom and ranked with the Hubs (a folded Group's hub, which names its Group).
   */
  role?: number | null;
  /** How far the camera is zoomed in at its node against the default framing, 1; absent is 1. */
  zoom?: number;
}

/** A box on screen, in CSS pixels from the canvas's top-left corner. */
export interface Rect { x0: number; x1: number; y0: number; y1: number }

export interface LabelBudgetOptions {
  /** Canvas size in CSS pixels. */
  width: number;
  height: number;
  /** Most ranked labels to show; pinned ones come on top. */
  budget: number;
  /** Ids shown by the last pick, for hysteresis. */
  previous: ReadonlySet<string>;
  /**
   * Boxes the labels keep off (the Group names on the map): an unpinned label over one is not
   * shown. Pinned labels ignore them, as they ignore the other labels.
   */
  obstacles?: readonly Rect[];
}

/**
 * Most ranked labels on a desktop screen, and on a phone-sized one. A label pill is larger
 * than a territory name (26 and 9, `territoryNames.ts`), and the overlap rule usually stops
 * well short of the budget once zoomed out, so the budget only binds zoomed in.
 */
export const LABEL_BUDGET = 30;
export const LABEL_BUDGET_COMPACT = 12;
/** Below this canvas width the screen counts as phone-sized (as for territory names). */
const COMPACT_WIDTH = 640;

/**
 * The least zoom, against the default framing, at which each role's labels compete: Hubs at any
 * zoom, Maps of maps from 1.25x, Maps from 2.2x, Linked from 5x, Unlinked from 9x.
 */
export const ROLE_ZOOM: Readonly<Record<number, number>> = { 5: 0, 4: 1.25, 3: 2.2, 2: 5, 1: 9 };
/** A label already shown keeps competing until the zoom falls this many times below its role's step. */
const ROLE_ZOOM_HYSTERESIS = 1.15;
/** Lower-role labels that compete at any zoom, picked by a hash of their ids. */
export const LABEL_SERENDIPITY = 12;
const TOP_ROLE = 5;

/** Whether a label of `role` competes at `zoom`; `shown` (it is on screen now) lets it stay a little longer. */
export const roleAdmitted = (role: number | null | undefined, zoom: number, shown: boolean): boolean =>
  role == null || zoom * (shown ? ROLE_ZOOM_HYSTERESIS : 1) >= (ROLE_ZOOM[role] ?? 0);

/**
 * The lower-role labels that compete at any zoom: the `LABEL_SERENDIPITY` unpinned ones below a
 * Hub with the least hash of their id. Neither the zoom nor the camera changes the pick.
 */
export const serendipityLabels = (candidates: readonly LabelCandidate[]): Set<string> => {
  const lucky: { id: string; hash: number }[] = [];
  for (const { id, pinned, role } of candidates) {
    if (!pinned && role != null && role < TOP_ROLE) lucky.push({ id, hash: hash01(`label:${id}`) });
  }
  lucky.sort((a, b) => a.hash - b.hash || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return new Set(lucky.slice(0, LABEL_SERENDIPITY).map(({ id }) => id));
};

/** A label already shown goes first while it ranks within the budget divided by this. */
const HYSTERESIS = 0.85;
/** A label already shown keeps its place this far (CSS px) past the canvas's edge. */
const EDGE_SLACK_PX = 40;
/** Clear space (CSS px) kept between two labels' boxes. */
const LABEL_GAP_PX = 2;

/** The camera counts as at rest, and labels are ranked again, once it has been still this long. */
export const LABEL_REST_MS = 150;
/** While the layout moves under a still camera, labels are ranked again at most this often. */
export const LABEL_REFRESH_MS = 500;

export const labelBudgetFor = (width: number): number =>
  width < COMPACT_WIDTH ? LABEL_BUDGET_COMPACT : LABEL_BUDGET;

/** Rank order: higher role first (no role with the Hubs), then shallower depth (outside the Hierarchy last), then more links, then id. */
export const compareLabelRank = (
  a: Pick<LabelCandidate, "id" | "depth" | "degree" | "role">,
  b: Pick<LabelCandidate, "id" | "depth" | "degree" | "role">,
): number => {
  const roleA = a.role ?? TOP_ROLE;
  const roleB = b.role ?? TOP_ROLE;
  if (roleA !== roleB) return roleB - roleA;
  const depthA = a.depth ?? Number.POSITIVE_INFINITY;
  const depthB = b.depth ?? Number.POSITIVE_INFINITY;
  if (depthA !== depthB) return depthA < depthB ? -1 : 1;
  if (a.degree !== b.degree) return b.degree - a.degree;
  // Code-unit order: locale-independent, so ties break the same way everywhere.
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

type Box = Extract<LabelSpot, { kind: "box" }>;

const overlaps = (a: Rect, b: Rect): boolean =>
  a.x0 < b.x1 + LABEL_GAP_PX && a.x1 + LABEL_GAP_PX > b.x0 && a.y0 < b.y1 + LABEL_GAP_PX && a.y1 + LABEL_GAP_PX > b.y0;

const onScreen = (spot: Box, slack: number, width: number, height: number): boolean => {
  const x = (spot.x0 + spot.x1) / 2;
  const y = (spot.y0 + spot.y1) / 2;
  return x >= -slack && x <= width + slack && y >= -slack && y <= height + slack;
};

export const chooseShownLabels = (
  candidates: readonly LabelCandidate[],
  { width, height, budget, previous, obstacles }: LabelBudgetOptions,
): Set<string> => {
  const shown = new Set<string>();
  // The obstacles come first: a label that overlaps one never takes its place.
  const boxes: Rect[] = obstacles ? [...obstacles] : [];
  // Labels whose role the zoom admits, then the serendipity ones it does not.
  const placed: LabelCandidate[] = [];
  const pending: LabelCandidate[] = [];
  const luckyPlaced: LabelCandidate[] = [];
  const luckyPending: LabelCandidate[] = [];
  const lucky = serendipityLabels(candidates);

  for (const candidate of candidates) {
    const { spot } = candidate;
    if (candidate.pinned) {
      shown.add(candidate.id);
      if (spot.kind === "box") boxes.push(spot);
      continue;
    }
    const wasShown = previous.has(candidate.id);
    const admitted = roleAdmitted(candidate.role, candidate.zoom ?? 1, wasShown);
    if (!admitted && !lucky.has(candidate.id)) continue;
    switch (spot.kind) {
      case "behind":
        break;
      case "pending":
        (admitted ? pending : luckyPending).push(candidate);
        break;
      case "box":
        if (onScreen(spot, wasShown ? EDGE_SLACK_PX : 0, width, height)) (admitted ? placed : luckyPlaced).push(candidate);
        break;
    }
  }

  placed.sort(compareLabelRank).push(...luckyPlaced.sort(compareLabelRank));
  pending.sort(compareLabelRank).push(...luckyPending.sort(compareLabelRank));
  // Shown labels that still rank within the margin go first, in rank order; then the rest.
  const keepRank = Math.ceil(budget / HYSTERESIS);
  const kept = placed.filter((candidate, rank) => rank < keepRank && previous.has(candidate.id));
  const keptIds = new Set(kept.map((candidate) => candidate.id));
  const order = [...kept, ...placed.filter((candidate) => !keptIds.has(candidate.id)), ...pending];

  let count = 0;
  for (const candidate of order) {
    if (count >= budget) break;
    const { spot } = candidate;
    if (spot.kind === "box") {
      if (boxes.some((other) => overlaps(spot, other))) continue;
      boxes.push(spot);
    }
    shown.add(candidate.id);
    count += 1;
  }
  return shown;
};

/**
 * A label's box on screen, centred on its anchor, estimated from its text the way
 * `DraggableLabel` sizes its pill before troika has measured it (deterministic, never measured).
 * `pxPerUnit` is how many CSS pixels one of the label's own units spans on screen.
 */
export const labelBoxAt = (x: number, y: number, text: string, pxPerUnit: number): LabelSpot => {
  const advance = LABEL_FONT_SIZE * LABEL_GLYPH_WIDTH;
  const textWidth = text.length * advance;
  // Troika wraps at spaces only: a name with none (`convertLinks.test.ts`) runs on one line
  // however long it is, and so does any word longer than the wrap width.
  let longestWord = 0;
  for (const word of text.split(/\s+/)) longestWord = Math.max(longestWord, word.length * advance);
  const lineWidth = Math.min(textWidth, Math.max(LABEL_MAX_TEXT_WIDTH, longestWord));
  const lines = lineWidth > 0 ? Math.max(1, Math.ceil(textWidth / lineWidth)) : 1;
  const halfWidth = ((lineWidth + LABEL_PADDING_X * 2) * pxPerUnit) / 2;
  const halfHeight = ((lines * LABEL_FONT_SIZE * LABEL_LINE_HEIGHT + LABEL_PADDING_Y * 2) * pxPerUnit) / 2;
  return { kind: "box", x0: x - halfWidth, y0: y - halfHeight, x1: x + halfWidth, y1: y + halfHeight };
};

/** What the label ranking waits on, frame by frame (times from `performance.now()`, ms). */
export interface LabelRankClock {
  now: number;
  /** The labels, the pins or the canvas changed: rank on this frame. */
  urgent: boolean;
  /** The camera moved since the last ranking. */
  cameraStale: boolean;
  /** The layout moved since the last ranking. */
  layoutStale: boolean;
  /** When the camera last moved. */
  cameraMovedAt: number;
  /** When the labels were last ranked. */
  rankedAt: number;
}

/**
 * How long until the labels are ranked again: 0 for this frame, null when nothing is pending.
 * Labels are ranked once the camera rests, never while it moves; a layout moving under a still
 * camera re-ranks them on a throttle.
 */
export const labelRankDelay = ({
  now,
  urgent,
  cameraStale,
  layoutStale,
  cameraMovedAt,
  rankedAt,
}: LabelRankClock): number | null => {
  if (urgent) return 0;
  if (!cameraStale && !layoutStale) return null;
  const restWait = Math.max(0, LABEL_REST_MS - (now - cameraMovedAt));
  if (cameraStale) return restWait;
  return Math.max(restWait, LABEL_REFRESH_MS - (now - rankedAt));
};
