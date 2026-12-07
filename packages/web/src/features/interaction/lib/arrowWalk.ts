/**
 * The directed walk (ticket semantra/obsidian-demo/152, the owner's design in
 * docs/plans/obsidian-demo-ideaverse-lessons.md, "143, part 2"): the arrow keys walk the graph by
 * link direction. A walk has a heading, forward (a node's outgoing links) or back (its incoming
 * ones). The choices are the neighbours along the heading, left to right on screen; Up steps to the
 * picked one, Left and Right move the pick (wrapping), Down turns the heading. Pure: positions come
 * in already projected, so this never touches a camera. `walkSelection.ts` is its live side.
 */

export type ArrowDirection = "up" | "down" | "left" | "right";

/** Maps a `KeyboardEvent.key` to the arrow it is, or `undefined` for any other key. */
export const ARROW_KEY_DIRECTIONS: Record<string, ArrowDirection> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

export type WalkHeading = "forward" | "back";

export interface ScreenPoint {
  x: number;
  y: number;
}

/** A link at the walk's node: its key, its ends and its relation (a vault's `up` comes first). */
export interface WalkEdge {
  key: string;
  source: string;
  target: string;
  relation?: string;
}

/** The choices along a heading, left to right, each with the link that reaches it, and the pick (-1: none). */
export interface WalkChoices {
  ids: string[];
  edgeKeys: string[];
  pick: number;
}

/** The relation that is picked first on arrival: a vault note's parent. */
export const UP_RELATION = "up";

export const turnHeading = (heading: WalkHeading): WalkHeading => (heading === "forward" ? "back" : "forward");

/**
 * The neighbours of `anchor` along `heading`, deduplicated (the first link to each is the one
 * emphasised, an `up` link before any other), ordered by screen x, left to right; a node with no
 * position goes after, by id. The pick is `keep` while it is still a choice; otherwise the target
 * of an `up` link from the anchor when it is one; otherwise the choice nearest straight up on screen.
 */
export const walkChoices = (
  anchor: string,
  heading: WalkHeading,
  edges: Iterable<WalkEdge>,
  screenOf: (id: string) => ScreenPoint | null,
  keep: string | null = null,
): WalkChoices => {
  const linkTo = new Map<string, WalkEdge>();
  for (const edge of edges) {
    const [from, to] = heading === "forward" ? [edge.source, edge.target] : [edge.target, edge.source];
    if (from !== anchor || to === anchor) continue;
    const had = linkTo.get(to);
    if (!had || (edge.relation === UP_RELATION && had.relation !== UP_RELATION)) linkTo.set(to, edge);
  }
  const at = new Map([...linkTo.keys()].map((id) => [id, screenOf(id)]));
  const ids = [...linkTo.keys()].sort((a, b) => {
    const [pa, pb] = [at.get(a), at.get(b)];
    if (pa && pb && pa.x !== pb.x) return pa.x - pb.x;
    if (Boolean(pa) !== Boolean(pb)) return pa ? -1 : 1;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  const edgeKeys = ids.map((id) => linkTo.get(id)!.key);

  const pickOf = (): number => {
    if (ids.length === 0) return -1;
    if (keep !== null && ids.includes(keep)) return ids.indexOf(keep);
    const parent = ids.findIndex((id) => linkTo.get(id)!.relation === UP_RELATION && linkTo.get(id)!.source === anchor);
    if (parent !== -1) return parent;
    return nearestStraightUp(screenOf(anchor), ids.map((id) => at.get(id) ?? null));
  };
  return { ids, edgeKeys, pick: pickOf() };
};

/** The index of the point whose direction from `origin` is closest to straight up; the nearer on a tie. 0 with no positions. */
const nearestStraightUp = (origin: ScreenPoint | null, points: readonly (ScreenPoint | null)[]): number => {
  if (!origin) return 0;
  let best = 0;
  let bestScore = -Infinity;
  points.forEach((point, index) => {
    if (!point) return;
    const dx = point.x - origin.x;
    const dy = point.y - origin.y;
    const dist = Math.hypot(dx, dy);
    if (dist === 0) return;
    // The cosine to straight up, then (by a hair) the nearer one.
    const score = dy / dist - dist * 1e-9;
    if (score > bestScore) {
      bestScore = score;
      best = index;
    }
  });
  return best;
};

/** The pick moved one choice left (-1) or right (1), wrapping at the ends; -1 with no choices. */
export const movePick = (choices: WalkChoices, step: 1 | -1): number =>
  choices.ids.length === 0 ? -1 : (choices.pick + step + choices.ids.length) % choices.ids.length;

/** How far ahead the walk shows and whether the rest is hidden, as the hint's line ends. */
export interface WalkHintReach {
  depth: number;
  hidden: boolean;
}

/**
 * The hint's line: "Forward · 2 of 5 · up: Parent note · reach 1", or what to do when there are no
 * choices, then "Hidden" while the rest is hidden.
 */
export const walkHintText = (
  heading: WalkHeading,
  pick: number,
  count: number,
  pickedLabel: string | null,
  { depth, hidden }: WalkHintReach,
): string => {
  const word = heading === "forward" ? "Forward" : "Back";
  const state =
    count === 0 || pick < 0
      ? `No links ${heading}, Down to turn ${turnHeading(heading)}`
      : `${word} · ${pick + 1} of ${count} · up: ${pickedLabel ?? ""}`;
  return [state, `reach ${depth}`, ...(hidden ? ["Hidden"] : [])].join(" · ");
};

/** How many of the trail's last notes the breadcrumb names. */
export const WALK_TRAIL_SHOWN = 4;

/** The trail as a breadcrumb, "Home → Projects → Semantra", its last four with a leading "…". Empty before the first step. */
export const walkTrailText = (labels: readonly string[]): string => {
  if (labels.length < 2) return "";
  const shown = labels.slice(-WALK_TRAIL_SHOWN).join(" → ");
  return labels.length > WALK_TRAIL_SHOWN ? `… → ${shown}` : shown;
};
