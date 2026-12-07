import { lookUpGroup } from "./groupings/groupMembers";
import { resolveSource } from "./pipelineResolver";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { pathStopSources, type PathSource, type Source } from "@/entities/query/model/derivedQuery";

/**
 * The route a path Query draws (`Source` kind `path`): the shortest ways through the Scene's
 * graph between its stops. Each stop is any Source (a node, a box, a Group, a query's result),
 * resolved to its nodes first.
 *
 * - Two stops or more: from each stop to the next, the shortest route from any of its nodes to
 *   the nearest node of the next (Group A to Group B, or node to node, in order).
 * - One stop: its nodes joined to each other, each by the shortest route to those already joined
 *   (the paths between a Group's members).
 *
 * Links run both ways, and relations in `avoid` are never walked (containment, so a path between
 * two parts does not cut through the Group that holds them, #148 H2). A route between two stops
 * longer than `maxHops` links is dropped; `routes: "all"` keeps every shortest route between two
 * stops instead of one (#233). Pure and deterministic: the same graph and stops give the same
 * route; a stop with no way to the next is skipped, and a stop with no nodes on the graph (a
 * Group that is gone) leaves no route at all (`emptyPathStops` says which).
 */

export interface PathRoute {
  nodes: Set<string>;
  edges: Set<string>;
}

type Graph = GraphologyBrain["graph"];

/** How a route between two stops is found. */
export interface PathRouteOptions {
  avoid?: readonly string[];
  maxHops?: number;
  routes?: "one" | "all";
}

interface Walk {
  avoid: ReadonlySet<string>;
  maxHops: number;
  all: boolean;
}

interface Found {
  nodes: string[];
  edges: string[];
}

/**
 * The shortest route from any of `from` to the nearest of `to`, or null when there is none within
 * the hop limit. With `all`, every parent at equal depth is kept and the union of every shortest
 * route to every nearest node of `to` comes back.
 */
const shortestRoute = (graph: Graph, from: readonly string[], to: ReadonlySet<string>, walk: Walk): Found | null => {
  const depth = new Map<string, number>();
  const parents = new Map<string, Array<{ node: string; edge: string }>>();
  let frontier: string[] = [];
  for (const node of from) {
    if (depth.has(node)) continue;
    depth.set(node, 0);
    parents.set(node, []);
    frontier.push(node);
  }

  // From the ends back to the start, through every parent kept, then put in route order.
  const unwind = (ends: readonly string[]): Found => {
    const nodes: string[] = [];
    const edges: string[] = [];
    const seenNodes = new Set<string>();
    const seenEdges = new Set<string>();
    let layer: string[] = [];
    for (const end of ends) {
      if (seenNodes.has(end)) continue;
      seenNodes.add(end);
      nodes.push(end);
      layer.push(end);
    }
    while (layer.length > 0) {
      const previous: string[] = [];
      for (const node of layer) {
        for (const step of parents.get(node) ?? []) {
          if (!seenEdges.has(step.edge)) {
            seenEdges.add(step.edge);
            edges.push(step.edge);
          }
          if (seenNodes.has(step.node)) continue;
          seenNodes.add(step.node);
          nodes.push(step.node);
          previous.push(step.node);
        }
      }
      layer = previous;
    }
    return { nodes: nodes.reverse(), edges: edges.reverse() };
  };

  const atStart = frontier.filter((node) => to.has(node));
  if (atStart.length > 0) return unwind(walk.all ? atStart : atStart.slice(0, 1));

  let level = 0;
  while (frontier.length > 0 && level < walk.maxHops) {
    level += 1;
    const next: string[] = [];
    const hits: string[] = [];
    for (const node of frontier) {
      for (const edge of graph.edges(node)) {
        const type = graph.getEdgeAttributes(edge)?.type;
        if (typeof type === "string" && walk.avoid.has(type)) continue;
        const [source, target] = graph.extremities(edge);
        const other = String(source) === node ? String(target) : String(source);
        const seen = depth.get(other);
        if (seen === undefined) {
          depth.set(other, level);
          parents.set(other, [{ node, edge: String(edge) }]);
          next.push(other);
          if (to.has(other)) {
            hits.push(other);
          }
        } else if (seen === level && (walk.all || parents.get(other)?.some((p) => p.node === node))) {
          parents.get(other)!.push({ node, edge: String(edge) });
        }
      }
      if (!walk.all && hits.length > 0) return unwind(hits.slice(0, 1));
    }
    if (hits.length > 0) return unwind(hits);
    frontier = next;
  }
  return null;
};

/**
 * The route through stops already resolved to node ids: each stop's ids on the graph, in order.
 * A stop with none on the graph leaves no route.
 */
export const routeThroughNodes = (
  brain: GraphologyBrain,
  stops: readonly (readonly string[])[],
  { avoid = [], maxHops, routes = "one" }: PathRouteOptions = {},
): PathRoute => {
  const { graph } = brain;
  const walk: Walk = {
    avoid: new Set(avoid),
    maxHops: maxHops ?? Number.POSITIVE_INFINITY,
    all: routes === "all",
  };
  const route: PathRoute = { nodes: new Set(), edges: new Set() };
  const add = (found: Found | null) => {
    for (const node of found?.nodes ?? []) route.nodes.add(node);
    for (const edge of found?.edges ?? []) route.edges.add(edge);
  };
  const present = stops.map((stop) => [...new Set(stop.filter((id) => graph.hasNode(id)))].sort());
  if (present.length === 0 || present.some((stop) => stop.length === 0)) return route;

  if (present.length === 1) {
    const [first, ...rest] = present[0]!;
    const joined = new Set([first!]);
    route.nodes.add(first!);
    for (const member of rest) {
      if (joined.has(member)) continue;
      const found = shortestRoute(graph, [...joined], new Set([member]), walk);
      add(found);
      for (const node of found?.nodes ?? [member]) joined.add(node);
      route.nodes.add(member);
    }
    return route;
  }

  for (let index = 0; index + 1 < present.length; index += 1) {
    add(shortestRoute(graph, present[index]!, new Set(present[index + 1]!), walk));
  }
  return route;
};

/** Each stop's nodes on the graph, in stop order, each sorted: what a path's stop rings mark. */
export const pathStopNodeIds = (brain: GraphologyBrain, path: PathSource): string[][] =>
  pathStopSources(path).map((stop) => [...resolveSource(brain, stop).nodes].sort());

/**
 * Why a stop holds no node: its Grouping line is deleted (`line-gone`), its Group is not among
 * the line's Groups now (`group-gone`: the key changed or the Group emptied), or any other
 * Source names nothing on the graph (`no-nodes`).
 */
export type EmptyStopReason = "line-gone" | "group-gone" | "no-nodes";

export interface EmptyPathStop {
  index: number;
  stop: Source;
  reason: EmptyStopReason;
}

/** The stops that hold no node, so the path can say which one leaves it without a route. */
export const emptyPathStops = (brain: GraphologyBrain, path: PathSource): EmptyPathStop[] => {
  const empty: EmptyPathStop[] = [];
  pathStopSources(path).forEach((stop, index) => {
    if (stop.kind === "inGroup") {
      const found = lookUpGroup(brain, stop.grouping, stop.group);
      if (found.kind !== "found") {
        empty.push({ index, stop, reason: found.kind });
        return;
      }
    }
    if (resolveSource(brain, stop).nodes.size === 0) empty.push({ index, stop, reason: "no-nodes" });
  });
  return empty;
};

/** The route a path Source draws: its stops resolved, then routed with its options. */
export const resolvePathRoute = (brain: GraphologyBrain, path: PathSource): PathRoute =>
  routeThroughNodes(brain, pathStopNodeIds(brain, path), {
    ...(path.avoid ? { avoid: path.avoid } : {}),
    ...(path.maxHops !== undefined ? { maxHops: path.maxHops } : {}),
    ...(path.routes ? { routes: path.routes } : {}),
  });

/** One link of a route read as a chain: the relation and which way it runs along the route. */
export interface RouteChainStep {
  label: string;
  /** The relation from the previous node to this one; absent on the first. */
  relation?: string;
  /** The link runs along the route (previous → this) rather than against it. */
  forward?: boolean;
}

/**
 * A one-route path as a chain, first stop to last (#262): each node's label with the relation that
 * joins it to the one before ("Lagrange's theorem -uses→ Subgroup.index -uses→ …"). Null when the
 * route is not one chain: no route, every route kept (`all routes`), or a stop the route skipped.
 */
export const routeChain = (brain: GraphologyBrain, path: PathSource): RouteChainStep[] | null => {
  if (path.routes === "all") return null;
  const { graph } = brain;
  const route = resolvePathRoute(brain, path);
  const nodes = [...route.nodes];
  if (nodes.length < 2 || route.edges.size !== nodes.length - 1) return null;
  const label = (id: string) => String(graph.getNodeAttribute(id, "label") ?? id);
  const steps: RouteChainStep[] = [{ label: label(nodes[0]!) }];
  for (let index = 1; index < nodes.length; index += 1) {
    const previous = nodes[index - 1]!;
    const node = nodes[index]!;
    const edge = [...route.edges].find((key) => {
      const [source, target] = graph.extremities(key).map(String);
      return (source === previous && target === node) || (source === node && target === previous);
    });
    if (edge === undefined) return null;
    const type = graph.getEdgeAttributes(edge)?.type;
    steps.push({
      label: label(node),
      ...(typeof type === "string" && type ? { relation: type } : {}),
      forward: String(graph.source(edge)) === previous,
    });
  }
  return steps;
};

/** The chain as one line of words: `A -uses→ B ←cites- C`. */
export const printRouteChain = (steps: readonly RouteChainStep[]): string =>
  steps
    .map((step, index) => {
      if (index === 0) return step.label;
      const relation = step.relation ?? "";
      const link = step.forward === false ? `←${relation}-` : `-${relation}→`;
      return `${link} ${step.label}`;
    })
    .join(" ");
