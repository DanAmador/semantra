/**
 * Which nodes of a graph matter most, by a number that is said out loud, and how the ones at the
 * top are joined ("the five most important theorems, and what connects them"). Pure: whoever has a
 * graph reads it through {@link RankGraph}, so a whole Dataset ranks without being drawn.
 */

export interface RankGraph {
  readonly nodeCount: number;
  id(node: number): string;
  /** The node an id names, or -1. */
  indexOf(id: string): number;
  label(node: number): string;
  kind(node: number): string | null;
  property(node: number, name: string): unknown;
  /** Each link leaving (`out`) or arriving at (`in`) a node, by its other end. */
  forEachLink(node: number, way: "in" | "out", visit: (other: number, relation: string) => void): void;
}

/** What a number says, in plain words: `each` after one node's number, `measure` for the ranking as a whole. */
export interface RankWords {
  /** "results rest on it", read after the number. */
  each: string;
  /** "how many results in Mathlib rest on it, directly or through others". */
  measure: string;
}

/** What "important" means in one kind of file, and how its nodes are joined; a file without one is ranked by its links. */
export interface ImportanceRule {
  /** Numbers the file already holds, tried in order: the first that a ranked node carries is used. */
  stored?: readonly (RankWords & { property: string })[];
  /**
   * For a file with too many nodes to all have a name people know: only nodes with `property` rank,
   * by everything that rests on them along `relations` (user to used). They are joined by the
   * nearest ones each reaches within `maxSteps`, never through one of the `skipMostUsed` nodes.
   */
  known?: RankWords & { property: string; relations: readonly string[]; maxSteps: number; skipMostUsed: number };
  /** The relations a chain between ranked nodes follows, either way along; absent: every one but containment. */
  chainRelations?: readonly string[];
}

export interface RankRules {
  importance?: ImportanceRule;
  /** Each relation that puts one node inside another, with the end its parent is at. */
  containment?: ReadonlyMap<string, "source" | "target">;
  /** The file says which way none of its links run, so links are counted, not links in. */
  undirected?: boolean;
}

export type RankMeasure = "important" | "linked" | "count" | "field";

export interface RankInput {
  by: RankMeasure;
  /** Only these nodes; absent: all. */
  among?: readonly number[];
  kind?: string;
  /** `count`: the kind counted inside each node, or beside it where it holds nothing. */
  countKind?: string;
  /** `field`: the number property to order by, largest first. */
  field?: string;
  /** `linked`: only links of this relation, `in` those that arrive, `out` those that leave, both when absent. */
  relation?: string;
  way?: "in" | "out";
  /** Only what this node reaches along the graph's own links, nearest first. */
  restsOn?: number;
  limit: number;
}

export interface RankedNode {
  node: number;
  value: number;
}

export interface Ranking extends RankWords {
  rows: RankedNode[];
  /** How many nodes had a number to rank by. */
  total: number;
}

/** Below this many known nodes a "best of the known ones" says little, so links decide. */
const MIN_KNOWN = 5;
/** A node with this many links is no stop on a chain: it joins everything and says nothing. */
const HUB_LINKS = 1_000;
const REST_DEPTH = 4;
/** At most this many links between one ranked node and the next. */
export const MAX_CHAIN_LINKS = 4;

const LINKS_IN: RankWords = { each: "links point to it", measure: "how many links point to it" };
const LINKS: RankWords = { each: "links", measure: "how many links it has" };

const linkCount = (graph: RankGraph, node: number, way: "in" | "out", follows?: (relation: string) => boolean): number => {
  let count = 0;
  graph.forEachLink(node, way, (_other, relation) => {
    if (!follows || follows(relation)) count += 1;
  });
  return count;
};

/** Everything that rests on `node`, directly or through others, itself left out; a cycle counts once. */
export const countDependents = (graph: RankGraph, node: number, relations: ReadonlySet<string>): number => {
  const seen = new Uint8Array(graph.nodeCount);
  seen[node] = 1;
  const stack = [node];
  let count = 0;
  while (stack.length > 0) {
    graph.forEachLink(stack.pop()!, "in", (user, relation) => {
      if (seen[user] || !relations.has(relation)) return;
      seen[user] = 1;
      count += 1;
      stack.push(user);
    });
  }
  return count;
};

/** How many nodes of `kind` a node holds at any depth; for one that holds nothing, how many it is linked to. */
const countOfKind = (graph: RankGraph, node: number, kind: string, containment: ReadonlyMap<string, "source" | "target">): number => {
  const seen = new Set([node]);
  const stack = [node];
  let inside = 0;
  while (stack.length > 0) {
    const parent = stack.pop()!;
    for (const way of ["in", "out"] as const) {
      const parentAt = way === "in" ? "target" : "source";
      graph.forEachLink(parent, way, (child, relation) => {
        if (containment.get(relation) !== parentAt || seen.has(child)) return;
        seen.add(child);
        stack.push(child);
        if (graph.kind(child) === kind) inside += 1;
      });
    }
  }
  if (seen.size > 1) return inside;
  const beside = new Set<number>();
  for (const way of ["in", "out"] as const) {
    graph.forEachLink(node, way, (other) => {
      if (other !== node && graph.kind(other) === kind) beside.add(other);
    });
  }
  return beside.size;
};

const isKnown = (graph: RankGraph, node: number, property: string): boolean => {
  const value = graph.property(node, property);
  return value !== undefined && value !== null && value !== "";
};

/** The `known` rule, where it is what joins these nodes: a file that holds its own numbers holds its own links too. */
const knownRuleFor = (graph: RankGraph, nodes: readonly number[], rules: RankRules): ImportanceRule["known"] => {
  const { known, stored } = rules.importance ?? {};
  if (!known || nodes.some((node) => stored?.some(({ property }) => isKnown(graph, node, property)))) return undefined;
  return nodes.every((node) => isKnown(graph, node, known.property)) ? known : undefined;
};

/** Whether a chain or a "rests on" may follow a relation. */
const walkable = (rules: RankRules): ((relation: string) => boolean) => {
  const only = rules.importance?.chainRelations;
  return (relation) => (only ? only.includes(relation) : !rules.containment?.has(relation));
};

interface KnownLink {
  to: number;
  /** The nodes between, in order. */
  through: number[];
}

/** What each known node rests on: the nearest known ones, and the way there (worked out once per graph). */
const knownLinksOf = (() => {
  const made = new WeakMap<RankGraph, Map<number, KnownLink[]>>();
  return (graph: RankGraph, rule: NonNullable<ImportanceRule["known"]>): Map<number, KnownLink[]> => {
    const ready = made.get(graph);
    if (ready) return ready;
    const relations = new Set(rule.relations);
    const known = new Set<number>();
    const uses = new Uint32Array(graph.nodeCount);
    const used: number[] = [];
    for (let node = 0; node < graph.nodeCount; node += 1) {
      if (isKnown(graph, node, rule.property)) known.add(node);
      graph.forEachLink(node, "in", (_user, relation) => {
        if (relations.has(relation)) uses[node] += 1;
      });
      if (uses[node] > 0) used.push(node);
    }
    const skipped = new Set(used.sort((a, b) => uses[b] - uses[a] || a - b).slice(0, rule.skipMostUsed));
    const links = new Map<number, KnownLink[]>();
    for (const from of known) {
      const cameFrom = new Map<number, number>([[from, -1]]);
      const found: KnownLink[] = [];
      let frontier = [from];
      for (let step = 0; step < rule.maxSteps && frontier.length > 0; step += 1) {
        const next: number[] = [];
        for (const node of frontier) {
          graph.forEachLink(node, "out", (used_, relation) => {
            if (cameFrom.has(used_) || !relations.has(relation)) return;
            cameFrom.set(used_, node);
            if (known.has(used_)) {
              const through: number[] = [];
              for (let at = node; at !== from; at = cameFrom.get(at)!) through.push(at);
              found.push({ to: used_, through: through.reverse() });
            } else if (!skipped.has(used_)) {
              next.push(used_);
            }
          });
        }
        frontier = next;
      }
      links.set(from, found);
    }
    made.set(graph, links);
    return links;
  };
})();

const top = (rows: RankedNode[], graph: RankGraph, limit: number, words: RankWords): Ranking => ({
  rows: rows.sort((a, b) => b.value - a.value || graph.label(a.node).localeCompare(graph.label(b.node))).slice(0, limit),
  total: rows.length,
  ...words,
});

const byLinks = (graph: RankGraph, candidates: readonly number[], limit: number): Ranking =>
  top(candidates.map((node) => ({ node, value: linkCount(graph, node, "in") + linkCount(graph, node, "out") })), graph, limit, LINKS);

const byImportance = (graph: RankGraph, candidates: readonly number[], limit: number, rules: RankRules): Ranking => {
  const rule = rules.importance;
  for (const stored of rule?.stored ?? []) {
    const rows = candidates.flatMap((node) => {
      const value = graph.property(node, stored.property);
      return typeof value === "number" ? [{ node, value }] : [];
    });
    if (rows.length > 0) return top(rows, graph, limit, { each: stored.each, measure: stored.measure });
  }
  if (rule?.known) {
    const { property, relations, each, measure } = rule.known;
    const known = candidates.filter((node) => isKnown(graph, node, property));
    if (known.length >= MIN_KNOWN) {
      const along = new Set(relations);
      return top(known.map((node) => ({ node, value: countDependents(graph, node, along) })), graph, limit, { each, measure });
    }
  }
  return rules.undirected
    ? byLinks(graph, candidates, limit)
    : // A folder holding a note, or a tag on it, says nothing about how much the note matters.
      top(candidates.map((node) => ({ node, value: linkCount(graph, node, "in", rule?.chainRelations && walkable(rules)) })), graph, limit, LINKS_IN);
};

/** What `root` rests on, by how many links away: along the file's own rests-on links, user to used. */
const reachedFrom = (graph: RankGraph, root: number, rules: RankRules): Map<number, number> => {
  const away = new Map<number, number>([[root, 0]]);
  const known = knownRuleFor(graph, [root], rules);
  const links = known ? knownLinksOf(graph, known) : null;
  const follows = walkable(rules);
  let frontier = [root];
  for (let step = 1; step <= REST_DEPTH && frontier.length > 0; step += 1) {
    const next: number[] = [];
    const reach = (other: number) => {
      if (away.has(other)) return;
      away.set(other, step);
      next.push(other);
    };
    for (const node of frontier) {
      if (links) for (const link of links.get(node) ?? []) reach(link.to);
      else graph.forEachLink(node, "out", (other, relation) => follows(relation) && reach(other));
    }
    frontier = next;
  }
  away.delete(root);
  return away;
};

/** The top `limit` nodes and what their numbers mean. Ties go by name, so the same graph ranks the same way. */
export const rankNodes = (graph: RankGraph, input: RankInput, rules: RankRules = {}): Ranking => {
  const fits = (node: number) => input.kind === undefined || graph.kind(node) === input.kind;
  if (input.restsOn !== undefined) {
    const root = input.restsOn;
    const among = input.among ? new Set(input.among) : null;
    const wanted = input.kind ?? graph.kind(root);
    const away = reachedFrom(graph, root, rules);
    const reached = [...away.keys()].filter((node) => graph.kind(node) === wanted && (!among || among.has(node)));
    // Nearest first; among equals the more important one.
    const weight = new Map(byImportance(graph, reached, reached.length, rules).rows.map((row) => [row.node, row.value]));
    const rows = reached
      .map((node) => ({ node, value: away.get(node)! }))
      .sort((a, b) => a.value - b.value || (weight.get(b.node) ?? 0) - (weight.get(a.node) ?? 0) || graph.label(a.node).localeCompare(graph.label(b.node)));
    return {
      rows: rows.slice(0, input.limit),
      total: rows.length,
      each: "links away",
      measure: `how close it is to ${graph.label(root)}`,
    };
  }
  const candidates = (input.among ?? Array.from({ length: graph.nodeCount }, (_, node) => node)).filter(fits);
  switch (input.by) {
    case "important":
      return byImportance(graph, candidates, input.limit, rules);
    case "linked": {
      const { relation, way } = input;
      if (relation === undefined) return byLinks(graph, candidates, input.limit);
      const only = (name: string) => name === relation;
      const count = (node: number) => (["in", "out"] as const).reduce((sum, side) => (way && way !== side ? sum : sum + linkCount(graph, node, side, only)), 0);
      const each = way === "in" ? `"${relation}" links point to it` : `"${relation}" links${way ? " of its own" : ""}`;
      return top(candidates.map((node) => ({ node, value: count(node) })), graph, input.limit, { each, measure: `how many ${each}` });
    }
    case "field": {
      const field = input.field ?? "";
      const rows = candidates.flatMap((node) => {
        const value = graph.property(node, field);
        return typeof value === "number" && Number.isFinite(value) ? [{ node, value }] : [];
      });
      return top(rows, graph, input.limit, { each: field, measure: `its ${field}` });
    }
    case "count": {
      const kind = input.countKind ?? "";
      const containment = rules.containment ?? new Map();
      return top(
        candidates.map((node) => ({ node, value: countOfKind(graph, node, kind, containment) })),
        graph,
        input.limit,
        { each: `${kind} nodes in it or linked to it`, measure: `how many ${kind} nodes it holds or links to` },
      );
    }
  }
};

export interface ChainLink {
  /** As the graph has it: `from` rests on, uses or points to `to`, whichever way the chain runs. */
  from: number;
  to: number;
  relation: string;
}

export interface JoinedNodes {
  /** Each a way from a node already joined to one that was not, end to end. */
  chains: { nodes: number[]; links: ChainLink[] }[];
  /** Nodes with no way to any of the others. */
  apart: number[];
}

interface Step {
  other: number;
  link: ChainLink;
  /** The nodes the link passes on its way to `other`, in order, for a file joined by its known nodes. */
  through: number[];
}

/** Every step a chain may take from a node: the file's own links but containment, or the links its known nodes rest by. */
const stepperOf = (graph: RankGraph, known: Map<number, KnownLink[]> | null, rules: RankRules): ((node: number) => Step[]) => {
  const follows = walkable(rules);
  let restedOnBy: Map<number, Step[]> | null = null;
  return (node) => {
    const steps: Step[] = [];
    if (known) {
      if (!restedOnBy) {
        restedOnBy = new Map();
        for (const [from, links] of known) {
          for (const { to, through } of links) {
            const step = { other: from, link: { from, to, relation: "rests on" }, through: [...through].reverse() };
            restedOnBy.set(to, [...(restedOnBy.get(to) ?? []), step]);
          }
        }
      }
      for (const { to, through } of known.get(node) ?? []) steps.push({ other: to, link: { from: node, to, relation: "rests on" }, through });
      return [...steps, ...(restedOnBy.get(node) ?? [])];
    }
    for (const way of ["out", "in"] as const) {
      graph.forEachLink(node, way, (other, relation) => {
        if (other === node || !follows(relation)) return;
        steps.push({ other, link: way === "out" ? { from: node, to: other, relation } : { from: other, to: node, relation }, through: [] });
      });
    }
    return steps;
  };
};

/** A way from one node to another, end to end. */
export interface Route {
  nodes: number[];
  links: ChainLink[];
}

const ROUTE_LINKS = 6;
/** A second route is worth showing only while it is not much longer than the first. */
const ROUTE_SLACK = 2;
/** Nodes one search may settle, so a search over a whole library ends. */
const ROUTE_NODES = 200_000;

/**
 * How two things are connected, best first: each route shares no node in between with the ones before
 * it. A stop costs more the more links it has, since a node linked to everything explains nothing, so a
 * route by way of a note about both wins over a shorter one by way of an index. Never through a hub.
 */
export const findRoutes = (
  graph: RankGraph,
  from: readonly number[],
  to: readonly number[],
  rules: RankRules = {},
  {
    limit = 1,
    maxLinks = ROUTE_LINKS,
    endCost = () => 0,
  }: {
    limit?: number;
    maxLinks?: number;
    /** With several nodes at an end: how much worse it is to start or stop at this one, where a plain link costs about 1. */
    endCost?: (node: number) => number;
  } = {}
): Route[] => {
  const ends = [...from, ...to];
  const rule = knownRuleFor(graph, ends, rules);
  const stepsOf = stepperOf(graph, rule ? knownLinksOf(graph, rule) : null, rules);
  const targets = new Set(to.filter((node) => !from.includes(node)));
  const degree = (node: number) => linkCount(graph, node, "in") + linkCount(graph, node, "out");
  const used = new Set<number>();
  const routes: Route[] = [];
  const usedDirect = new Set<string>();

  const search = (): Route | null => {
    interface Reached { cost: number; links: number; came: { node: number; step: Step } | null }
    // Costs are small, so nodes wait in buckets by cost: no heap needed.
    const SCALE = 4;
    const startsAt = from.map((node) => [node, Math.round(SCALE * endCost(node))] as const);
    const best = new Map<number, Reached>(startsAt.map(([node, cost]) => [node, { cost, links: 0, came: null }]));
    const buckets: number[][] = [];
    for (const [node, cost] of startsAt) (buckets[cost] ??= []).push(node);
    const settled = new Set<number>();
    for (let at = 0; at < buckets.length; at += 1) {
      const waiting = buckets[at] ?? [];
      for (let turn = 0; turn < waiting.length; turn += 1) {
        const node = waiting[turn];
        if (settled.has(node)) continue;
        settled.add(node);
        const reached = best.get(node)!;
        if (targets.has(node)) {
          const nodes = [node];
          const links: ChainLink[] = [];
          for (let step = reached.came; step; step = best.get(step.node)!.came) {
            nodes.push(...[...step.step.through].reverse(), step.node);
            links.push(step.step.link);
          }
          return { nodes: nodes.reverse(), links: links.reverse() };
        }
        if (reached.links >= maxLinks || settled.size > ROUTE_NODES) continue;
        for (const step of stepsOf(node)) {
          if (settled.has(step.other) || used.has(step.other) || step.through.some((middle) => used.has(middle))) continue;
          const isEnd = targets.has(step.other);
          if (isEnd && usedDirect.has(`${node} ${step.other}`)) continue;
          const links = isEnd ? 0 : degree(step.other);
          if (!rule && links >= HUB_LINKS) continue;
          const cost = reached.cost + SCALE + (isEnd ? Math.round(SCALE * endCost(step.other)) : Math.round(Math.log2(1 + links)));
          const known = best.get(step.other);
          if (known && known.cost <= cost) continue;
          best.set(step.other, { cost, links: reached.links + 1, came: { node, step } });
          (buckets[cost] ??= []).push(step.other);
        }
      }
    }
    return null;
  };

  while (routes.length < limit) {
    const route = search();
    if (!route || (routes[0] && route.links.length > routes[0].links.length + ROUTE_SLACK)) break;
    routes.push(route);
    const middle = route.nodes.slice(1, -1);
    middle.forEach((node) => used.add(node));
    if (middle.length === 0) usedDirect.add(`${route.nodes[0]} ${route.nodes[route.nodes.length - 1]}`);
  }
  return routes;
};

/**
 * The given nodes joined by short chains of the graph's own links, followed either way: each next
 * one from whatever is joined so far (the nodes in between included), so there are never more
 * chains than nodes to join. A node in the middle that touches many of them is preferred. No chain
 * is made up: what cannot be reached in {@link MAX_CHAIN_LINKS} links is `apart`.
 */
export const joinNodes = (graph: RankGraph, ids: readonly number[], rules: RankRules = {}, maxLinks = MAX_CHAIN_LINKS): JoinedNodes => {
  const rule = knownRuleFor(graph, ids, rules);
  const known = rule ? knownLinksOf(graph, rule) : null;
  const stepsOf = stepperOf(graph, known, rules);

  const wanted = new Set(ids);
  const touches = new Map<number, number>();
  for (const id of wanted) {
    for (const other of new Set(stepsOf(id).map((step) => step.other))) touches.set(other, (touches.get(other) ?? 0) + 1);
  }
  const isHub = (node: number) => !known && !wanted.has(node) && linkCount(graph, node, "in") + linkCount(graph, node, "out") >= HUB_LINKS;

  const chains: JoinedNodes["chains"] = [];
  const left = new Set(ids);
  const apart: number[] = [];
  while (left.size > 0) {
    const [start] = left;
    left.delete(start);
    const joined = new Set([start]);
    let grew = false;
    for (;;) {
      const cameFrom = new Map<number, { node: number; step: Step } | null>([...joined].map((node) => [node, null]));
      let frontier = [...joined];
      let end = -1;
      for (let length = 0; length < maxLinks && frontier.length > 0 && end < 0; length += 1) {
        const next: number[] = [];
        for (const node of frontier.sort((a, b) => (touches.get(b) ?? 0) - (touches.get(a) ?? 0))) {
          for (const step of stepsOf(node)) {
            if (cameFrom.has(step.other)) continue;
            cameFrom.set(step.other, { node, step });
            if (left.has(step.other)) {
              end = step.other;
              break;
            }
            if (!isHub(step.other)) next.push(step.other);
          }
          if (end >= 0) break;
        }
        frontier = next;
      }
      if (end < 0) break;
      const nodes = [end];
      const links: ChainLink[] = [];
      for (let at = cameFrom.get(end); at; at = cameFrom.get(at.node)) {
        // `through` runs from `at.node` to the other end; this walks back from that end.
        nodes.push(...[...at.step.through].reverse(), at.node);
        links.push(at.step.link);
      }
      nodes.reverse();
      chains.push({ nodes, links: links.reverse() });
      for (const node of nodes) {
        joined.add(node);
        left.delete(node);
      }
      grew = true;
    }
    if (!grew) apart.push(start);
  }
  return { chains, apart };
};
