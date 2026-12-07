import type { GraphFact, GraphFactsGraph } from "./graphFacts";

/**
 * A node's role (semantra/obsidian-demo/144): where it sits in the graph's structure, highest
 * first. Worked out from the links alone, so it means the same on any Dataset, a vault or not.
 */
export const ROLES = ["Hub", "Map of maps", "Map", "Linked", "Unlinked"] as const;
export type Role = (typeof ROLES)[number];

export interface NodeRole {
  role: Role;
  /** Why, in one sentence: "Map: links to 14 notes, 3 of them maps". */
  reason: string;
}

/** Links that file a node somewhere rather than say something about it: they count for no role. */
const STRUCTURE = new Set(["contains", "tagged", "on_canvas", "bookmarked"]);
const MAP_WORD = /\b(?:mocs?|maps?)\b/i;
const MAP_KINDS = new Set(["map", "moc"]);
const HOME_NAMES = new Set(["home"]);

const notes = (count: number): string => `${count} ${count === 1 ? "note" : "notes"}`;

/** "linked from 3 notes, links to 1 note"; "no links" for none. */
const linksPhrase = (inCount: number, outCount: number): string =>
  [inCount > 0 ? `linked from ${notes(inCount)}` : "", outCount > 0 ? `links to ${notes(outCount)}` : ""]
    .filter(Boolean)
    .join(", ") || "no links";

/** "links to 14 notes, 3 of them maps". */
const mapsPhrase = (outCount: number, maps: number): string =>
  `links to ${notes(outCount)}${maps === 0 ? "" : maps === 1 ? ", 1 of them a map" : `, ${maps} of them maps`}`;

/**
 * Each node's role and its reason, from the graph's links (every link but structure; distinct
 * neighbours, a link to itself none). Score = ln(1+in) + 0.6 ln(1+out) + 0.3 ln(1+up in) +
 * 0.8 √(ln(1+in) ln(1+out)); an `up` link counts as in and out like any link, and its in side again.
 * - Hub: a note named Home, or the top max(3, min(25, round(√n / 4))) nodes by score (score > 0).
 * - Map of maps: a map linking 3 or more maps, or score ≥ 6.5.
 * - Map: "MOC" or "map" as a word in its name, its kind map or moc, 10 or more out-links; or score ≥ 5.5.
 * - Linked: any link. Unlinked: none.
 */
export const nodeRoles = (graph: GraphFactsGraph): ReadonlyMap<string, NodeRole> => {
  const ids = new Set(graph.nodes.map((node) => node.id));
  const ins = new Map<string, Set<string>>();
  const outs = new Map<string, Set<string>>();
  const upIns = new Map<string, Set<string>>();
  const add = (map: Map<string, Set<string>>, id: string, other: string) => {
    const set = map.get(id);
    if (set) set.add(other);
    else map.set(id, new Set([other]));
  };
  for (const link of graph.links) {
    if (link.source === link.target || STRUCTURE.has(link.type ?? "") || !ids.has(link.source) || !ids.has(link.target)) continue;
    add(outs, link.source, link.target);
    add(ins, link.target, link.source);
    if (link.type === "up") add(upIns, link.target, link.source);
  }
  const inOf = (id: string) => ins.get(id)?.size ?? 0;
  const outOf = (id: string) => outs.get(id)?.size ?? 0;
  const score = new Map<string, number>();
  for (const id of ids) {
    const i = Math.log1p(inOf(id));
    const o = Math.log1p(outOf(id));
    score.set(id, i + 0.6 * o + 0.3 * Math.log1p(upIns.get(id)?.size ?? 0) + 0.8 * Math.sqrt(i * o));
  }

  // Why a node is a map by its own look, or null.
  const mapWhy = new Map<string, string>();
  for (const node of graph.nodes) {
    const word = MAP_WORD.exec(node.label ?? "")?.[0];
    const kind = (node.type ?? "").toLowerCase();
    const why = word
      ? `"${word}" in its name`
      : MAP_KINDS.has(kind)
        ? `its kind is ${kind}`
        : outOf(node.id) >= 10
          ? mapsPhrase(outOf(node.id), 0)
          : null;
    if (why) mapWhy.set(node.id, why);
  }
  const mapsLinked = (id: string) => [...(outs.get(id) ?? [])].filter((other) => mapWhy.has(other)).length;

  const hubCount = Math.max(3, Math.min(25, Math.round(Math.sqrt(ids.size) / 4)));
  const ranked = [...ids]
    .filter((id) => score.get(id)! > 0)
    .sort((a, b) => score.get(b)! - score.get(a)! || (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, hubCount);
  const top = new Set(ranked);

  const roles = new Map<string, NodeRole>();
  for (const node of graph.nodes) {
    const { id } = node;
    const s = score.get(id)!;
    const links = linksPhrase(inOf(id), outOf(id));
    const maps = mapWhy.has(id) ? mapsLinked(id) : 0;
    const why = mapWhy.get(id);
    const [role, reason]: [Role, string] = HOME_NAMES.has((node.label ?? "").trim().toLowerCase())
      ? ["Hub", "the home note"]
      : top.has(id)
        ? ["Hub", `one of the ${notes(hubCount)} with the most links, ${links}`]
        : maps >= 3
          ? ["Map of maps", mapsPhrase(outOf(id), maps)]
          : s >= 6.5
            ? ["Map of maps", links]
            : why
              ? ["Map", maps > 0 && why.startsWith("links to") ? mapsPhrase(outOf(id), maps) : why]
              : s >= 5.5
                ? ["Map", links]
                : inOf(id) + outOf(id) > 0
                  ? ["Linked", links]
                  : ["Unlinked", links];
    roles.set(id, { role, reason: `${role}: ${reason}` });
  }
  return roles;
};

// Every fact of one graph reads the same graph object, so the value and its reason share one pass.
const rolesByGraph = new WeakMap<GraphFactsGraph, ReadonlyMap<string, NodeRole>>();
const rolesOf = (graph: GraphFactsGraph): ReadonlyMap<string, NodeRole> => {
  let roles = rolesByGraph.get(graph);
  if (!roles) rolesByGraph.set(graph, (roles = nodeRoles(graph)));
  return roles;
};

/** Each node's role as a Graph fact: five named Groups in role order, Hub first. */
export const ROLE_FACT: GraphFact = {
  name: "role",
  kind: "category",
  categories: ROLES,
  hint: "each node's place in the graph",
  workOut: (graph) => new Map([...rolesOf(graph)].map(([id, { role }]) => [id, role])),
  reasonOf: (graph, nodeId) => rolesOf(graph).get(nodeId)?.reason,
};
