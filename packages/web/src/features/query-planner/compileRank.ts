import { findRoutes, joinNodes, rankNodes, type RankGraph, type RankMeasure, type Route } from "@semantra/core";
import { RANK_LIMITS, type AnswerLink, type AnswerRanking, type Selector } from "@semantra/core/api";

import type { PlannerNode } from "./sceneDigest";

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

/**
 * What a folder or a tag holds, the folders inside it included, each with the way down to it; null for
 * a node that says something itself. Which it is, the data says: a holder has no link that a chain may
 * follow (`chainRelations`), only links that file things under it.
 */
export const membersOf = ({ graph, rules }: PlannerRankSource, node: number): Map<number, Route> | null => {
  const follows = rules.importance?.chainRelations;
  if (!follows) return null;
  const says = new Set(follows);
  const isHolder = (at: number) => {
    let holder = true;
    for (const way of ["in", "out"] as const) graph.forEachLink(at, way, (_, relation) => (holder &&= !says.has(relation)));
    return holder;
  };
  if (!isHolder(node)) return null;
  const members = new Map<number, Route>();
  const waiting: Route[] = [{ nodes: [node], links: [] }];
  const seen = new Set([node]);
  for (const route of waiting) {
    const at = route.nodes[route.nodes.length - 1];
    for (const way of ["out", "in"] as const) {
      graph.forEachLink(at, way, (other, relation) => {
        if (seen.has(other)) return;
        const link = way === "out" ? { from: at, to: other, relation } : { from: other, to: at, relation };
        const next = { nodes: [...route.nodes, other], links: [...route.links, link] };
        // The folder a folder is in holds it, not the other way round. A note with no links of its own is still a note.
        if (graph.kind(other) === graph.kind(at) && isHolder(other)) {
          if (way === "in") return;
          waiting.push(next);
        } else members.set(other, next);
        seen.add(other);
      });
    }
  }
  return members.size > 0 ? members : null;
};

const reversed = (route: Route): Route => ({ nodes: [...route.nodes].reverse(), links: [...route.links].reverse() });

/** How two nodes are connected, by what the data says of them: up to three ways that share no stop. Null when none is found. */
export const compileRoutes = (source: PlannerRankSource, from: number, to: number, drawn: ReadonlySet<string>): FoundStep | null => {
  const { graph, rules } = source;
  // A folder is connected to something by what its notes say, not by the folder both lie in.
  const [startsAt, endsAt] = [membersOf(source, from), membersOf(source, to)];
  const starts = startsAt ? [...startsAt.keys()] : [from];
  const ends = endsAt ? [...endsAt.keys()] : [to];
  const shared = startsAt || endsAt ? starts.filter((node) => endsAt?.has(node) ?? node === to) : [];
  const found = [
    ...shared.slice(0, 1).map((node): Route => ({ nodes: [node], links: [] })),
    ...findRoutes(graph, starts, ends, rules, { limit: MAX_ROUTES }),
  ].slice(0, MAX_ROUTES);
  if (found.length === 0) return null;
  const routes = found.map((route) => {
    const head = startsAt?.get(route.nodes[0]);
    const tail = endsAt?.get(route.nodes[route.nodes.length - 1]);
    const back = tail && reversed(tail);
    return {
      nodes: [...(head ? head.nodes.slice(0, -1) : []), ...route.nodes, ...(back ? back.nodes.slice(1) : [])],
      links: [...(head?.links ?? []), ...route.links, ...(back?.links ?? [])],
    };
  });
  const title = `Path from "${graph.label(from)}" to "${graph.label(to)}"`;
  const { commands, chains, loaded } = drawJoined(source, drawn, title, [from, to], { chains: routes, apart: [] });
  return {
    commands,
    summary: `${title}${routes.length > 1 ? `, ${routes.length} ways` : ""}${loaded}`,
    ranked: { measure: "", about: [from, to].map((node) => ({ id: graph.id(node), label: graph.label(node) })), rows: [], chains, apart: [], followUps: [] },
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
      ? `Top ${rows.length}${ranking.total > rows.length ? ` of ${ranking.total.toLocaleString("en-US")}` : ""} ${kind ? `${what} nodes` : what}`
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
