import { byEdgeId, byId, derive, edgePattern, neighbors, type Source } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import type { QueryProjection } from "@/entities/query/model/queryProjection";
import type { WalkHeading } from "@/features/interaction/lib/arrowWalk";

/**
 * The path focus (#237): while a path is shown, everything off its route fades. "Shown" is a path
 * Query that is switched on and highlights, the same set that draws its route in the path look
 * (`evaluateTraversal`'s `pathEdgeKeys`), so the fade and the route always come and go together.
 */

const isShownPath = (query: NamedQuery): boolean =>
  query.enabled !== false &&
  query.action === "highlight" &&
  query.producer.kind === "pipeline" &&
  query.producer.source.kind === "path";

/** The path Queries that are shown, in list order. */
export const selectShownPaths: QueryProjection<NamedQuery[]> = (queries) => queries.filter(isShownPath);

/** Whether any path is shown: the link shader fades the links off its route while it is. */
export const selectPathFocus: QueryProjection<boolean> = (queries) => queries.some(isShownPath);

/** What a shown path holds: its route, after any effectors it carries. */
export const shownPathSource = (query: NamedQuery): Source => {
  const producer = query.producer;
  if (producer.kind !== "pipeline") return byId([]);
  return producer.effectors.length > 0
    ? { kind: "derive", source: producer.source, effectors: producer.effectors }
    : producer.source;
};

/** The arrow keys' walk as the fade reads it (ticket semantra/obsidian-demo/153). */
export interface FocusWalk {
  anchor: string;
  heading: WalkHeading;
  /** Steps ahead along the heading that stay shown. */
  depth: number;
  trailNodeIds: readonly string[];
  trailEdgeKeys: readonly string[];
}

/**
 * The links the walk can reach: from where it stands along its heading, out to `depth` steps. The
 * walk highlights them (`systemQueries.ts`), so the way it can grow pulses in its direction.
 */
export const walkReachLinksSource = (walk: FocusWalk): Source => {
  const way = walk.heading === "forward" ? "out" : "in";
  const at = byId([walk.anchor]);
  return edgePattern(derive(at, [neighbors(walk.depth - 1, way)]), way, undefined, derive(at, [neighbors(walk.depth, way)]));
};

/**
 * What the walk keeps: its trail, nodes and links, and everything reachable from where it stands
 * along its heading (outgoing links forward, incoming back) within `depth` steps, nodes and the links
 * between them that way. Depth 1 is the walk's choices and their links.
 */
const walkKeptSource = (walk: FocusWalk): Source => {
  const way = walk.heading === "forward" ? "out" : "in";
  const at = byId([walk.anchor]);
  const reach = derive(at, [neighbors(walk.depth, way)]);
  const sources: Source[] = [byId(walk.trailNodeIds), reach, walkReachLinksSource(walk)];
  if (walk.trailEdgeKeys.length > 0) sources.push(byEdgeId([...walk.trailEdgeKeys]));
  return { kind: "or", sources };
};

/** What the selection holds, which lifts out of the fade. */
export interface FocusSelection {
  nodeIds: readonly string[];
  edgeKeys: readonly string[];
  /**
   * The arrow keys' walk standing at a selected node: then that node keeps only the walk's trail and
   * reach (`walkKeptSource`), not its whole neighbourhood, so the way the walk can go reads at a glance.
   */
  walk?: FocusWalk;
}

/**
 * Everything the fade dims: every node and every link but those of the routes and the selection.
 * A selected node keeps its links and the nodes at their other ends, so its links read whole
 * (a link with a faded end draws faded); a selected link keeps itself. Resolved by `not`, which
 * takes the links off the kept set as well as the nodes, a stray link between two route nodes
 * included.
 */
export const pathFocusSource = (routes: readonly Source[], selection: FocusSelection): Source => {
  const kept: Source[] = [...routes];
  const walk = selection.walk && selection.nodeIds.includes(selection.walk.anchor) ? selection.walk : null;
  const others = walk ? selection.nodeIds.filter((id) => id !== walk.anchor) : selection.nodeIds;
  if (walk) kept.push(walkKeptSource(walk));
  if (others.length > 0) {
    const selected = byId(others);
    kept.push({ kind: "derive", source: selected, effectors: [{ kind: "neighbors", depth: 1, direction: "both" }] });
    kept.push({ kind: "edgePattern", from: selected, direction: "both" });
  }
  if (selection.edgeKeys.length > 0) kept.push({ kind: "byEdgeId", keys: [...selection.edgeKeys] });
  return { kind: "not", source: kept.length === 1 ? kept[0]! : { kind: "or", sources: kept } };
};
