import { findRoutes, joinNodes, rankNodes, type RankGraph, type RankMeasure, type Route } from "@semantra/core";
import { RANK_LIMITS, type AnswerLink, type AnswerRanking, type Selector } from "@semantra/core/api";

import { wordsOf, type PlannerNode } from "./sceneDigest";

import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { planFor, proposalForPlan, type RemoteHost } from "@/entities/query/lib/remoteHost";
import type { RankSource } from "@/entities/query/model/connector";
import { byId, pathThrough, type Source } from "@/entities/query/model/derivedQuery";

/**
 * "The five most important theorems, and what connects them", worked out here and never by the
 * model: the ranking and the chains come from the graph's own links, each with its number.
 */

/** A graph to rank; `host` is the source that can bring in a node the Scene does not draw. */
export interface PlannerRankSource extends RankSource {
  host?: RemoteHost;
}

export interface NamedStop {
  id: string;
  label: string;
}

/** What a rank, path or read step found, as the panel shows it and the answer is written from it. */
export interface RankedAnswer {
  /** What the numbers of `rows` count; "" without a ranking. */
  measure: string;
  /** A path between two topics: the notes that are about both, which connect them by themselves. */
  both?: NamedStop[];
  /** What the step is about, first things first: the ranked nodes, a path's ends, the notes read. */
  about: NamedStop[];
  rows: (NamedStop & { value: number; each: string })[];
  /** Each chain by its stops; `links[i]` joins `stops[i]` and `stops[i + 1]`, as the graph has it. */
  chains: { stops: NamedStop[]; links: AnswerLink[] }[];
  apart: NamedStop[];
  /** Questions this same graph can answer next. */
  followUps: string[];
}

export interface RankRequest {
  source: PlannerRankSource;
  by: RankMeasure;
  kind?: string;
  countKind?: string;
  field?: string;
  relation?: string;
  way?: "in" | "out";
  among?: readonly string[];
  /** What `among` is, after the title: "in sb-workflow". */
  within?: string;
  restsOn?: number;
  limit?: number;
}

const MAX_FOLLOW_UPS = 3;

/** Names as people type them: any dash is a hyphen, any apostrophe a straight one. */
const plainName = (name: string) =>
  name
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .trim()
    .toLowerCase();

/** "sb hub", "sb-hub" and "SB_Hub" are one name to a person. */
const spoken = (name: string): string => plainName(name).replace(/[-_\s]+/g, " ");

/**
 * The node an entity selector names in a graph to rank: its id, its exact name, else the shortest name
 * it starts. An id whose node has another name altogether gives way to a node named exactly so.
 */
export const findRankNode = (graph: RankGraph, selector: Selector): number => {
  const byItsId = selector.id ? graph.indexOf(selector.id) : -1;
  if (!selector.label) return byItsId;
  const wanted = spoken(selector.label);
  if (byItsId >= 0 && spoken(graph.label(byItsId)).includes(wanted)) return byItsId;
  let best = -1;
  for (let node = 0; node < graph.nodeCount; node += 1) {
    const name = spoken(graph.label(node));
    if (name === wanted) return node;
    if (name.startsWith(wanted) && (best < 0 || name.length < graph.label(best).length)) best = node;
  }
  return byItsId >= 0 ? byItsId : best;
};

/** The Scene's own nodes and links as a graph to rank, for data no attached source can rank. */
export const sceneRankSource = (
  nodes: readonly PlannerNode[],
  links: readonly { source: string; target: string; type?: string | null }[]
): PlannerRankSource => {
  const numberOf = new Map(nodes.map((node, at) => [node.id, at]));
  let sides: Record<"in" | "out", [other: number, relation: string][][]> | null = null;
  const linksOf = () => {
    if (!sides) {
      sides = { in: nodes.map(() => []), out: nodes.map(() => []) };
      for (const { source, target, type } of links) {
        const from = numberOf.get(source);
        const to = numberOf.get(target);
        if (from === undefined || to === undefined) continue;
        sides.out[from].push([to, type ?? ""]);
        sides.in[to].push([from, type ?? ""]);
      }
    }
    return sides;
  };
  return {
    graph: {
      nodeCount: nodes.length,
      id: (node) => nodes[node].id,
      indexOf: (id) => numberOf.get(id) ?? -1,
      label: (node) => nodes[node].label ?? nodes[node].id,
      kind: (node) => nodes[node].type ?? null,
      property: (node, name) => nodes[node].properties?.[name],
      forEachLink: (node, way, visit) => {
        for (const [other, relation] of linksOf()[way][node]) visit(other, relation);
      },
    },
    rules: {},
    kinds: [...new Set(nodes.flatMap((node) => (node.type ? [node.type] : [])))],
  };
};

const effect = (source: Source, label: string): QueryCommand => ({
  family: "traversal",
  kind: "applyEffect",
  source,
  effectors: [],
  action: "highlight",
  label,
});

interface Joined {
  commands: QueryCommand[];
  chains: RankedAnswer["chains"];
  apart: NamedStop[];
  /** Said after a summary when nodes have to be brought in first. */
  loaded: string;
}

/**
 * The queries that draw some nodes and the chains between them: one that brings in what is not drawn,
 * one over exactly the `lead` nodes in order, and one path per chain (a node no chain reaches is a path
 * of its own, so it does not fade with the rest).
 */
const drawJoined = (
  { graph, host }: PlannerRankSource,
  drawn: ReadonlySet<string>,
  title: string,
  lead: readonly number[],
  { chains, apart }: { chains: readonly Route[]; apart: readonly number[] }
): Joined => {
  const stop = (node: number): NamedStop => ({ id: graph.id(node), label: graph.label(node) });
  const drawnChains = chains.map((chain) => {
    let at = chain.nodes[0];
    const stops = [stop(at)];
    for (const link of chain.links) {
      at = link.from === at ? link.to : link.from;
      stops.push(stop(at));
    }
    return {
      ids: chain.nodes.map((node) => graph.id(node)),
      stops,
      links: chain.links.map((link) => ({ source: graph.id(link.from), target: graph.id(link.to), relation: link.relation || "links to" })),
    };
  });
  const leadIds = lead.map((node) => graph.id(node));
  const shown = [...new Set([...leadIds, ...drawnChains.flatMap((chain) => chain.ids), ...apart.map((node) => graph.id(node))])];
  const commands: QueryCommand[] = [];
  const missing = shown.some((id) => !drawn.has(id));
  if (missing && host) {
    commands.push({
      family: "remote",
      proposal: proposalForPlan(planFor(host, { kind: "load", within: { roots: shown, depth: 0 } }), `Bring these nodes from ${host.sourceName}.`),
    });
  }
  commands.push(effect(byId(leadIds), title));
  for (const chain of drawnChains) {
    commands.push(
      effect(
        // Every node is a stop, so the Scene draws this chain and no other of the same length.
        pathThrough(chain.ids.map((id) => [id]), [], { maxHops: 1 }),
        `${chain.stops[0].label} to ${chain.stops[chain.stops.length - 1].label}`
      )
    );
  }
  for (const node of apart) commands.push(effect(pathThrough([[graph.id(node)]]), graph.label(node)));
  return {
    commands,
    chains: drawnChains.map(({ stops, links }) => ({ stops, links })),
    apart: apart.map(stop),
    loaded: missing && host ? `, loaded from ${host.sourceName}` : "",
  };
};

export interface FoundStep {
  commands: QueryCommand[];
  summary: string;
  ranked: RankedAnswer;
}

const MAX_ROUTES = 3;

/** Kinds that only hold others (a folder, a tag): none of their nodes links to anything it does not contain, nor is linked to by a chain's kind of link. */
const holderKinds = new WeakMap<RankGraph, ReadonlySet<string>>();
const holderKindsOf = ({ graph, rules }: PlannerRankSource): ReadonlySet<string> => {
  let kinds = holderKinds.get(graph);
  if (!kinds) {
    const all = new Set<string>();
    const speaking = new Set<string>();
    const says = new Set(rules.importance?.chainRelations);
    for (let node = 0; node < graph.nodeCount; node += 1) {
      const kind = graph.kind(node);
      if (kind === null) continue;
      all.add(kind);
      if (speaking.has(kind)) continue;
      graph.forEachLink(node, "out", (_, relation) => {
        if (!rules.containment?.has(relation)) speaking.add(kind);
      });
      graph.forEachLink(node, "in", (_, relation) => {
        if (says.has(relation)) speaking.add(kind);
      });
    }
    kinds = new Set([...all].filter((kind) => !speaking.has(kind)));
    holderKinds.set(graph, kinds);
  }
  return kinds;
};

/**
 * What a folder or a tag holds, the folders inside it included, each with the way down to it; null for
 * a node that says something itself, and for one that holds nothing.
 */
export const membersOf = (source: PlannerRankSource, node: number): Map<number, Route> | null => {
  const { graph, rules } = source;
  const says = new Set(rules.importance?.chainRelations);
  const isHolder = (at: number) => holderKindsOf(source).has(graph.kind(at) ?? "");
  if (says.size === 0 || !isHolder(node)) return null;
  const members = new Map<number, Route>();
  const waiting: Route[] = [{ nodes: [node], links: [] }];
  const seen = new Set([node]);
  for (const route of waiting) {
    const at = route.nodes[route.nodes.length - 1];
    for (const way of ["out", "in"] as const) {
      graph.forEachLink(at, way, (other, relation) => {
        // Down only: the folder a folder is in holds it, not the other way round. A note names its tag itself.
        const down = rules.containment?.has(relation) ? way === "out" : way === "in" && !says.has(relation);
        if (!down || seen.has(other)) return;
        seen.add(other);
        const link = way === "out" ? { from: at, to: other, relation } : { from: other, to: at, relation };
        const next = { nodes: [...route.nodes, other], links: [...route.links, link] };
        if (graph.kind(other) === graph.kind(at)) waiting.push(next);
        else members.set(other, next);
      });
    }
  }
  return members.size > 0 ? members : null;
};

const reversed = (route: Route): Route => ({ nodes: [...route.nodes].reverse(), links: [...route.links].reverse() });

/** One end of a path: the nodes it may start or stop at. */
interface RouteEnd {
  /** As the person says it. */
  name: string;
  nodes: readonly number[];
  /** Folders and tags of that name, with the way down to what they hold. */
  held: ReadonlyMap<number, Route>;
  /** Every node that says something about it, not only the closest: what it shares with the other end is looked for here. */
  touches: ReadonlySet<number>;
  /** One thing the person named, not a topic. */
  single: boolean;
}

/** Notes further down a search than this say little about it. */
const RELEVANT = 200;
/** How many notes stand for a topic no folder or tag is named after. */
const TOPIC_NOTES = 12;

/**
 * What an end of a path means: the one node it names, else what every folder and tag of that name
 * holds and, where notes were read, the notes most about it. People ask about topics ("the hub", "Codex")
 * far more often than they say a note's whole name.
 */
const routeEnd = (source: PlannerRankSource, selector: Selector, earlier: ReadonlySet<string>, asTopic: boolean): RouteEnd => {
  const { graph } = source;
  const named = selector.id ? graph.indexOf(selector.id) : -1;
  const name = selector.label ?? (named >= 0 ? graph.label(named) : "");
  const wanted = spoken(name);
  const isHeld = (node: number) => holderKindsOf(source).has(graph.kind(node) ?? "");
  const one = (node: number): RouteEnd => ({ name: graph.label(node), nodes: [node], held: new Map(), touches: new Set([node]), single: true });
  const readsText = source.readsText?.() ?? false;

  const exact: number[] = [];
  for (let node = 0; node < graph.nodeCount; node += 1) if (spoken(graph.label(node)) === wanted) exact.push(node);
  if (named >= 0 && !exact.includes(named) && (earlier.has(graph.id(named)) || (!readsText && exact.length === 0))) exact.unshift(named);
  if (!asTopic) {
    const own = named >= 0 && exact.includes(named) ? named : exact[0];
    // Of two things with one name, the note is meant before the folder it lies in.
    const note = own !== undefined && !isHeld(own) ? own : exact.find((node) => !isHeld(node));
    if (note !== undefined) return one(note);
  }
  const held = new Map<number, Route>();
  for (const node of exact) for (const [member, route] of membersOf(source, node) ?? []) if (!held.has(member)) held.set(member, route);
  const about = readsText ? (source.search?.(name, RELEVANT) ?? []) : [];
  // The search takes "stripe" and "strip" for one word; a note whose name says the topic is surely about it.
  const words = wordsOf(wanted);
  const saying = words.length > 0 ? about.filter((node) => words.every((word) => spoken(graph.label(node)).includes(word))) : [];
  const closest = saying.length > 0 ? saying : about;
  const nodes = [...new Set([...exact.filter((node) => !isHeld(node)), ...held.keys(), ...closest.slice(0, TOPIC_NOTES)])];
  if (nodes.length > 0) return { name, nodes, held, touches: new Set([...nodes, ...about]), single: false };
  const nearest = findRankNode(graph, selector);
  return nearest >= 0 ? one(nearest) : { name, nodes: [], held, touches: new Set(), single: false };
};

/** Starting at a note that is not about the question is as bad as this many links more. */
const OFF_TOPIC = 3;
const MAX_BOTH = 2;
/** A note near the top of the search for both names is about both. */
const ABOUT_BOTH = 12;

/**
 * How two things are connected, by what the data says of them: the notes that are about both, then up
 * to three chains that share no stop, from the notes closest to the question. Null when there is none.
 */
export const compileRoutes = (
  source: PlannerRankSource,
  fromSelector: Selector,
  toSelector: Selector,
  drawn: ReadonlySet<string>,
  earlierIds: readonly string[] = []
): FoundStep | null => {
  const { graph, rules } = source;
  const earlier = new Set(earlierIds);
  const attempt = (asTopic: boolean) => {
    const [from, to] = [fromSelector, toSelector].map((selector) => routeEnd(source, selector, earlier, asTopic));
    if (from.nodes.length === 0 || to.nodes.length === 0) return null;
    if (from.single && to.single && from.nodes[0] === to.nodes[0]) return null;
    const isTopic = !from.single || !to.single;
    const closest = new Map((isTopic ? (source.search?.(`${from.name} ${to.name}`, RELEVANT) ?? []) : []).map((node, at) => [node, at]));
    const both = [...closest.keys()].slice(0, ABOUT_BOTH).filter((node) => from.touches.has(node) && to.touches.has(node)).slice(0, MAX_BOTH);
    const routes = findRoutes(graph, from.nodes, to.nodes, rules, {
      limit: MAX_ROUTES,
      ...(closest.size > 0 ? { endCost: (node: number) => OFF_TOPIC * Math.sqrt((closest.get(node) ?? RELEVANT) / RELEVANT) } : {}),
    });
    return both.length > 0 || routes.length > 0 ? { from, to, both, routes } : null;
  };
  // A named note that nothing links is still a topic others write about.
  const found = attempt(false) ?? (source.readsText?.() ? attempt(true) : null);
  if (!found) return null;
  const { from, to, both } = found;
  // The folder or tag itself is worth a stop only when it holds the note directly.
  const holderOf = (end: RouteEnd, node: number) => {
    const route = end.held.get(node);
    return route?.links.length === 1 ? route : undefined;
  };
  const routes = found.routes.map((route) => {
    const head = holderOf(from, route.nodes[0]);
    const tail = holderOf(to, route.nodes[route.nodes.length - 1]);
    const back = tail && reversed(tail);
    return {
      nodes: [...(head ? head.nodes.slice(0, -1) : []), ...route.nodes, ...(back ? back.nodes.slice(1) : [])],
      links: [...(head?.links ?? []), ...route.links, ...(back?.links ?? [])],
    };
  });
  const lead = [...new Set([...both, ...found.routes.flatMap((route) => [route.nodes[0], route.nodes[route.nodes.length - 1]])])];
  const title = `Path from "${from.name}" to "${to.name}"`;
  const { commands, chains, loaded } = drawJoined(source, drawn, title, lead, { chains: routes, apart: [] });
  const stops = (nodes: readonly number[]) => nodes.map((node) => ({ id: graph.id(node), label: graph.label(node) }));
  const ways = [
    ...(both.length > 0 ? [`${both.length} ${both.length === 1 ? "note" : "notes"} about both`] : []),
    ...(routes.length > 1 ? [`${routes.length} ways`] : []),
  ];
  return {
    commands,
    summary: `${title}${ways.length > 0 ? `, ${ways.join(", ")}` : ""}${loaded}`,
    ranked: { measure: "", ...(both.length > 0 ? { both: stops(both) } : {}), about: stops(lead), rows: [], chains, apart: [], followUps: [] },
  };
};

/** Notes that share a word with everything are joined to everything, so only close ones are. */
const READ_CHAIN_LINKS = 2;

/** The notes an answer is read from, drawn with the short chains between them. */
export const compileRead = (source: PlannerRankSource, notes: readonly number[], title: string, drawn: ReadonlySet<string>): FoundStep => {
  const { graph, rules } = source;
  const joined = joinNodes(graph, notes, rules, READ_CHAIN_LINKS);
  const { commands, chains, loaded } = drawJoined(source, drawn, title, notes, { chains: joined.chains, apart: joined.chains.length > 0 ? joined.apart : [] });
  return {
    commands,
    summary: `${title}${loaded}`,
    ranked: { measure: "", about: notes.map((node) => ({ id: graph.id(node), label: graph.label(node) })), rows: [], chains, apart: [], followUps: [] },
  };
};

/** The ranking, its chains, and the queries that draw them. Null when nothing has a number to rank by. */
export const compileRanking = (
  request: RankRequest,
  drawn: ReadonlySet<string>
): FoundStep | null => {
  const { source, by, kind, countKind, field, relation, way, among, restsOn } = request;
  const { graph, rules } = source;
  const limit = Math.min(RANK_LIMITS.max, Math.max(1, Math.round(request.limit ?? RANK_LIMITS.default)));
  const ranking = rankNodes(
    graph,
    {
      by,
      limit,
      ...(kind ? { kind } : {}),
      ...(countKind ? { countKind } : {}),
      ...(field ? { field } : {}),
      ...(relation ? { relation, ...(way ? { way } : {}) } : {}),
      ...(among ? { among: among.map((id) => graph.indexOf(id)).filter((node) => node >= 0) } : {}),
      ...(restsOn !== undefined ? { restsOn } : {}),
    },
    rules
  );
  const rows = ranking.rows.filter((row) => row.value > 0);
  if (rows.length === 0) return null;

  const stop = (node: number): NamedStop => ({ id: graph.id(node), label: graph.label(node) });
  const { chains, apart } = joinNodes(
    graph,
    [...(restsOn === undefined ? [] : [restsOn]), ...rows.map((row) => row.node)],
    rules
  );
  const what = kind ?? "nodes";
  const title =
    restsOn === undefined
      ? `Top ${rows.length}${ranking.total > rows.length ? ` of ${ranking.total.toLocaleString("en-US")}` : ""} ${kind ? `${what} nodes` : what}${request.within ? ` ${request.within}` : ""}`
      : `What ${graph.label(restsOn)} rests on`;
  const joined = drawJoined(source, drawn, title, rows.map((row) => row.node), { chains, apart });

  // Only a node that does rest on something is worth asking about.
  const verb = rules.importance?.stored || rules.importance?.known ? "rest on" : "link to";
  const followUps = [...new Set(chains.flatMap((chain) => chain.links.map((link) => link.from)))]
    .filter((node) => node !== restsOn)
    .slice(0, MAX_FOLLOW_UPS)
    .map((node) => `What does ${graph.label(node)} ${verb}?`);

  return {
    commands: joined.commands,
    summary: `${title}, ${restsOn === undefined ? `by ${ranking.measure}` : "nearest first"}${joined.loaded}`,
    ranked: {
      measure: ranking.measure,
      about: rows.map((row) => stop(row.node)),
      rows: rows.map((row) => ({ ...stop(row.node), value: row.value, each: ranking.each })),
      chains: joined.chains,
      apart: joined.apart,
      followUps,
    },
  };
};

/** The ranking as the answer request carries it. */
export const answerRankingOf = (ranked: RankedAnswer): AnswerRanking => ({
  measure: ranked.measure,
  rows: ranked.rows.map(({ id, value, each }) => ({ id, value, each })),
  chains: ranked.chains.map((chain) => chain.links),
  apart: ranked.apart.map((node) => node.id),
});
