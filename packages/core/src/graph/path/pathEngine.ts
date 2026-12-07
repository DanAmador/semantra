/**
 * One path engine for every source (#261): a bounded bidirectional search that meets in the
 * middle, lifted from the Wikidata path finder. Where neighbours come from is injected (a
 * `frontier`: SPARQL for Wikidata, a Dataset's adjacency for files), as is an optional scorer
 * that ranks a step's candidates (Wikidata's intent beam). Every source gets the same limits —
 * hops, nodes expanded per step, a time budget, relations to avoid, hubs never routed through —
 * and the same three endings: `found`, an honest `notFound`, or `budgetExceeded` (a limit was
 * hit first, so a path may still exist).
 *
 * The loop is written once as a generator that asks for frontiers and scores; `findPath` drives
 * it asynchronously and `findPathSync` drives it in a single call stack, so a source whose
 * neighbours are in memory answers synchronously. Pure: no clock, no store, no network.
 */

/** Which end a frontier grows from: the sources' side or the targets' side. */
export type PathSide = "source" | "target";

/** One neighbour of a frontier node, in the link's real direction relative to `from`. */
export interface FrontierRow {
  /** The frontier node the neighbour was found from. */
  from: string;
  neighbor: string;
  /** The relation (a Wikidata property, a link type) joining them. */
  relation: string;
  /** `out`: the link runs `from` -> `neighbor`; `in`: `neighbor` -> `from`. */
  direction: "in" | "out";
  /** The source's own id for the link, when it has one (a file's link id). */
  linkId?: string;
}

export interface FrontierExpansion {
  rows: readonly FrontierRow[];
  /** True when the source cut a node's neighbours short (a row cap), so a path may be hidden. */
  truncated: boolean;
}

/** Who are these nodes' neighbours. Sync or async. */
export type PathFrontier = (
  ids: readonly string[],
  side: PathSide
) => FrontierExpansion | Promise<FrontierExpansion>;

/**
 * Ranks (and may cut) one step's rows; the engine keeps the order it returns. Returning fewer
 * distinct neighbours than it was given counts as a limit, like a frontier cap.
 */
export type PathScorer = (
  rows: readonly FrontierRow[],
  side: PathSide
) => readonly FrontierRow[] | Promise<readonly FrontierRow[]>;

export interface PathEngineOptions {
  /** Steps in total, both sides together. Default {@link DEFAULT_MAX_HOPS}. */
  maxHops?: number;
  /** Nodes expanded per step; the rest of a frontier is dropped (a limit). Default {@link DEFAULT_MAX_FRONTIER}. */
  maxFrontier?: number;
  /** Wall-clock ceiling for the search, in ms; needs `now`. No ceiling when either is absent. */
  timeBudgetMs?: number;
  /** The clock the budget reads (`Date.now`, or a test's). Read once up front, then once per step. */
  now?: () => number;
  /** Relations never followed. */
  avoidRelations?: ReadonlySet<string> | readonly string[];
  /**
   * Nodes never routed through (a list, or a rule such as a degree cutoff). A hub can still be
   * an end, and a path still meets at a hub the other side already holds. Skipping a hub is a
   * rule, not a limit: it never turns `notFound` into `budgetExceeded`.
   */
  hubs?: ReadonlySet<string> | ((id: string) => boolean);
  /**
   * `either` (default): links are followed both ways. `forward`: only from source to target in
   * the links' own direction (the sources' side follows `out`, the targets' side follows `in`).
   */
  direction?: "either" | "forward";
  scorer?: PathScorer;
  signal?: AbortSignal;
}

/** One link of a found path, oriented source -> target along the route. */
export interface PathStep {
  /** The node nearer the sources. */
  from: string;
  /** The node nearer the targets. */
  to: string;
  relation: string;
  /** The link's real direction: `out` runs `from` -> `to`, `in` runs `to` -> `from`. */
  direction: "in" | "out";
  linkId?: string;
}

export interface FoundPath {
  /** Source first, target last. */
  nodes: string[];
  /** `nodes.length - 1` steps, in route order. */
  steps: PathStep[];
}

export type PathOutcome =
  | { outcome: "found"; path: FoundPath }
  | { outcome: "notFound" }
  | { outcome: "budgetExceeded" };

export const DEFAULT_MAX_HOPS = 6;
export const DEFAULT_MAX_FRONTIER = 40;

/** How a node was reached on one side, and from where. */
interface Parent {
  parent: string;
  relation: string;
  /** The link's real direction relative to `parent`. */
  direction: "in" | "out";
  linkId?: string;
}

type Ask =
  | { kind: "frontier"; ids: readonly string[]; side: PathSide }
  | { kind: "score"; rows: readonly FrontierRow[]; side: PathSide };

type Answer = FrontierExpansion | readonly FrontierRow[];

const flip = (direction: "in" | "out"): "in" | "out" => (direction === "out" ? "in" : "out");

const reconstruct = (
  meet: string,
  fwd: Map<string, Parent | null>,
  bwd: Map<string, Parent | null>
): FoundPath => {
  const nodes: string[] = [meet];
  const steps: PathStep[] = [];
  // Sources' side: meet -> ... -> a source, prepended so the source comes first.
  let cur = meet;
  for (let p = fwd.get(cur); p; p = fwd.get(cur)) {
    steps.unshift({ from: p.parent, to: cur, relation: p.relation, direction: p.direction, ...(p.linkId === undefined ? {} : { linkId: p.linkId }) });
    nodes.unshift(p.parent);
    cur = p.parent;
  }
  // Targets' side: meet -> ... -> a target, appended. The link was found from `p.parent`, so
  // along the route (cur -> parent) its direction flips.
  cur = meet;
  for (let p = bwd.get(cur); p; p = bwd.get(cur)) {
    steps.push({ from: cur, to: p.parent, relation: p.relation, direction: flip(p.direction), ...(p.linkId === undefined ? {} : { linkId: p.linkId }) });
    nodes.push(p.parent);
    cur = p.parent;
  }
  return { nodes, steps };
};

const distinctNeighbours = (rows: readonly FrontierRow[]): number =>
  new Set(rows.map((row) => row.neighbor)).size;

function* search(
  sourceIds: readonly string[],
  targetIds: readonly string[],
  opts: PathEngineOptions
): Generator<Ask, PathOutcome, Answer> {
  const sources = [...new Set(sourceIds.filter(Boolean))];
  const targets = [...new Set(targetIds.filter(Boolean))];
  if (sources.length === 0 || targets.length === 0) return { outcome: "notFound" };

  // An id on both sides is a one-node path; the first such source wins.
  const targetSet = new Set(targets);
  for (const s of sources) {
    if (targetSet.has(s)) return { outcome: "found", path: { nodes: [s], steps: [] } };
  }

  const maxHops = opts.maxHops ?? DEFAULT_MAX_HOPS;
  const maxFrontier = opts.maxFrontier ?? DEFAULT_MAX_FRONTIER;
  const { now, timeBudgetMs } = opts;
  // Read once, up front: a deadline computed from a moving `now()` would never expire.
  const deadline = now && timeBudgetMs !== undefined ? now() + timeBudgetMs : undefined;
  const outOfTime = () => deadline !== undefined && now!() >= deadline;
  const avoid = opts.avoidRelations ? new Set(opts.avoidRelations) : undefined;
  const hubs = opts.hubs;
  const isHub = hubs === undefined ? undefined : typeof hubs === "function" ? hubs : (id: string) => hubs.has(id);
  const forwardOnly = opts.direction === "forward";

  // Both sides seeded with every end; reconstruct() stops at whichever root a branch came from.
  const fwd = new Map<string, Parent | null>(sources.map((s) => [s, null]));
  const bwd = new Map<string, Parent | null>(targets.map((t) => [t, null]));
  let fwdFrontier = [...sources];
  let bwdFrontier = [...targets];

  // True once a limit cut the search (frontier slice, scorer cut, a source's row cap, time):
  // then a missing path is `budgetExceeded`, never a false `notFound`.
  let truncated = false;
  // True once a side ran dry; only then, with nothing truncated, is a missing path `notFound`.
  let frontierEmptied = false;

  for (let hop = 0; hop < maxHops; hop++) {
    opts.signal?.throwIfAborted();
    if (outOfTime()) {
      truncated = true;
      break;
    }
    // Always grow the smaller side: that is what keeps cost down.
    const expandFwd = fwdFrontier.length <= bwdFrontier.length;
    const side: PathSide = expandFwd ? "source" : "target";
    const visited = expandFwd ? fwd : bwd;
    const other = expandFwd ? bwd : fwd;
    const fullFrontier = expandFwd ? fwdFrontier : bwdFrontier;
    if (fullFrontier.length === 0) {
      frontierEmptied = true;
      break;
    }
    const frontier = fullFrontier.slice(0, maxFrontier);
    // Dropped frontier nodes are never queued again.
    if (fullFrontier.length > maxFrontier) truncated = true;

    const expansion = (yield { kind: "frontier", ids: frontier, side }) as FrontierExpansion;
    if (expansion.truncated) truncated = true;

    const wanted = forwardOnly ? (expandFwd ? "out" : "in") : undefined;
    const followed =
      avoid || wanted
        ? expansion.rows.filter(
            (row) => (!avoid || !avoid.has(row.relation)) && (!wanted || row.direction === wanted)
          )
        : expansion.rows;

    // A scorer may be a round-trip of its own. Past the deadline there is no budget left to
    // rank with, but the rows this step already paid for may hold a meet, so scan them
    // unranked; the top of the loop ends the search next pass.
    const ranked =
      opts.scorer && !outOfTime()
        ? ((yield { kind: "score", rows: followed, side }) as readonly FrontierRow[])
        : followed;
    if (distinctNeighbours(ranked) < distinctNeighbours(followed)) truncated = true;

    const next: string[] = [];
    for (const row of ranked) {
      if (visited.has(row.neighbor)) continue;
      const meets = other.has(row.neighbor);
      // A hub is never a stop on the way, but the far side may already hold it (an end).
      if (!meets && isHub?.(row.neighbor)) continue;
      visited.set(row.neighbor, {
        parent: row.from,
        relation: row.relation,
        direction: row.direction,
        ...(row.linkId === undefined ? {} : { linkId: row.linkId }),
      });
      // Meet in the middle: with whole levels expanded, the first node both sides hold is on a
      // shortest path of the explored (bounded) graph.
      if (meets) return { outcome: "found", path: reconstruct(row.neighbor, fwd, bwd) };
      next.push(row.neighbor);
    }
    if (expandFwd) fwdFrontier = next;
    else bwdFrontier = next;
  }
  return frontierEmptied && !truncated ? { outcome: "notFound" } : { outcome: "budgetExceeded" };
}

const answer = (ask: Ask, frontier: PathFrontier, scorer: PathScorer | undefined) =>
  ask.kind === "frontier" ? frontier(ask.ids, ask.side) : scorer!(ask.rows, ask.side);

/** Bounded bidirectional search between two sets of ends; the frontier and scorer may be async. */
export const findPath = async (
  sources: readonly string[],
  targets: readonly string[],
  frontier: PathFrontier,
  opts: PathEngineOptions = {}
): Promise<PathOutcome> => {
  const run = search(sources, targets, opts);
  for (let step = run.next(); ; ) {
    if (step.done) return step.value;
    step = run.next(await answer(step.value, frontier, opts.scorer));
  }
};

/** {@link findPath} in one call stack, for a frontier (and scorer) that answer synchronously. */
export const findPathSync = (
  sources: readonly string[],
  targets: readonly string[],
  frontier: PathFrontier,
  opts: PathEngineOptions = {}
): PathOutcome => {
  const run = search(sources, targets, opts);
  for (let step = run.next(); ; ) {
    if (step.done) return step.value;
    const reply = answer(step.value, frontier, opts.scorer);
    if (reply instanceof Promise) {
      throw new Error("findPathSync needs a synchronous frontier and scorer; use findPath.");
    }
    step = run.next(reply);
  }
};
