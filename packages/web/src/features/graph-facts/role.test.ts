import { describe, expect, it } from "vitest";

import { graphFactEntry, workOutGraphFacts, type GraphFactsGraph } from "./graphFacts";
import { nodeRoles, ROLE_FACT, ROLES } from "./role";

import { resolveGroupingKeyWord } from "@/entities/query/command/text/groupingGrammar";
import type { GroupingKeyVocabulary } from "@/entities/query/model/grouping";
import { computeGroupingMembership } from "@/features/scene/derivation/groupings/groupingMembership";

/**
 * A node's role (semantra/obsidian-demo/144): Hub, Map of maps, Map, Linked or Unlinked, worked out
 * from the links alone, with the reason the Inspector shows.
 */

type Node = GraphFactsGraph["nodes"][number];
type Link = GraphFactsGraph["links"][number];

const range = (prefix: string, count: number) => Array.from({ length: count }, (_, at) => `${prefix}${at}`);

/**
 * Three hubs h0-h2, each linked to and from the same 60 leaves, so they out-score every node a test
 * adds; then the nodes and links a test adds.
 */
const withHubs = (nodes: Node[], links: Link[]): GraphFactsGraph => {
  const leaves = range("leaf", 60);
  const hubLinks = range("h", 3).flatMap((hub) =>
    leaves.flatMap((leaf) => [
      { source: hub, target: leaf, type: "links_to" },
      { source: leaf, target: hub, type: "links_to" },
    ]),
  );
  return {
    nodes: [...[...range("h", 3), ...leaves].map((id): Node => ({ id, label: id })), ...nodes],
    links: [...hubLinks, ...links],
  };
};

/** `count` fresh nodes named `prefix0..`, each linking to (or from) `id`. */
const fan = (id: string, prefix: string, count: number, direction: "in" | "out") => ({
  nodes: range(prefix, count).map((other) => ({ id: other, label: other })),
  links: range(prefix, count).map((other) =>
    direction === "in" ? { source: other, target: id, type: "links_to" } : { source: id, target: other, type: "links_to" },
  ),
});

const roleOf = (graph: GraphFactsGraph, id: string) => nodeRoles(graph).get(id);

describe("a node's role", () => {
  it("is Hub for a note named Home, whatever its links", () => {
    const graph = withHubs([{ id: "home", label: "Home" }], []);
    expect(roleOf(graph, "home")).toEqual({ role: "Hub", reason: "Hub: the home note" });
  });

  it("is Hub for the top max(3, min(25, round(√n / 4))) nodes by score", () => {
    const graph = withHubs([], []);
    expect(roleOf(graph, "h0")).toEqual({
      role: "Hub",
      reason: "Hub: one of the 3 notes with the most links, linked from 60 notes, links to 60 notes",
    });
    expect(roleOf(graph, "leaf0")?.role).toBe("Linked");
    // 1,600 nodes: √1600 / 4 = 10 hubs.
    const big: GraphFactsGraph = {
      nodes: range("n", 1600).map((id) => ({ id })),
      links: range("n", 1599).map((id, at) => ({ source: id, target: `n${at + 1}` })),
    };
    expect([...nodeRoles(big).values()].filter((role) => role.role === "Hub")).toHaveLength(10);
  });

  it("counts an `up` in-link again, on its own term", () => {
    // Two strong nodes, then p and q with one in-link each: q's is an `up` link, so q takes the third Hub.
    const strong = [fan("a", "ai", 5, "in"), fan("b", "bi", 5, "in")];
    const graph: GraphFactsGraph = {
      nodes: [{ id: "a" }, { id: "b" }, { id: "p" }, { id: "q" }, { id: "x" }, { id: "y" }, ...strong.flatMap((part) => part.nodes)],
      links: [{ source: "x", target: "p", type: "links_to" }, { source: "y", target: "q", type: "up" }, ...strong.flatMap((part) => part.links)],
    };
    expect(roleOf(graph, "q")?.role).toBe("Hub");
    expect(roleOf(graph, "p")?.role).toBe("Linked");
  });

  it("is Map for MOC or map as a word in the name, a kind of map or moc, or 10 or more out-links", () => {
    const tenOut = fan("list", "item", 11, "out");
    const graph = withHubs(
      [
        { id: "moc", label: "Science MOC" },
        { id: "map", label: "Art map" },
        { id: "mapping", label: "Mapping tools" },
        { id: "kind", label: "Gallery", type: "moc" },
        { id: "list", label: "Reading list" },
        ...tenOut.nodes,
      ],
      [...tenOut.links, { source: "list", target: "moc", type: "links_to" }, { source: "mapping", target: "moc", type: "links_to" }],
    );
    expect(roleOf(graph, "moc")).toEqual({ role: "Map", reason: 'Map: "MOC" in its name' });
    expect(roleOf(graph, "map")).toEqual({ role: "Map", reason: 'Map: "map" in its name' });
    expect(roleOf(graph, "kind")).toEqual({ role: "Map", reason: "Map: its kind is moc" });
    expect(roleOf(graph, "list")).toEqual({ role: "Map", reason: "Map: links to 12 notes, 1 of them a map" });
    // "Mapping" is no word "map".
    expect(roleOf(graph, "mapping")).toEqual({ role: "Linked", reason: "Linked: links to 1 note" });
  });

  it("is Map by score: 5.5 or more", () => {
    // in 20, out 5: ln 21 + 0.6 ln 6 + 0.8 √(ln 21 · ln 6) ≈ 5.98.
    const ins = fan("busy", "fan", 20, "in");
    const outs = fan("busy", "out", 5, "out");
    const graph = withHubs([{ id: "busy" }, ...ins.nodes, ...outs.nodes], [...ins.links, ...outs.links]);
    expect(roleOf(graph, "busy")).toEqual({ role: "Map", reason: "Map: linked from 20 notes, links to 5 notes" });
  });

  it("is Map of maps for a map linking 3 or more maps", () => {
    const graph = withHubs(
      [
        { id: "index", label: "Index", type: "map" },
        { id: "m1", label: "Science MOC" },
        { id: "m2", label: "Art map" },
        { id: "m3", label: "Gallery", type: "moc" },
      ],
      ["m1", "m2", "m3"].map((target) => ({ source: "index", target, type: "links_to" })),
    );
    expect(roleOf(graph, "index")).toEqual({ role: "Map of maps", reason: "Map of maps: links to 3 notes, 3 of them maps" });
  });

  it("is Map of maps by score: 6.5 or more", () => {
    // in 30, out 9 (no map): ln 31 + 0.6 ln 10 + 0.8 √(ln 31 · ln 10) ≈ 7.06.
    const ins = fan("busy", "fan", 30, "in");
    const outs = fan("busy", "out", 9, "out");
    const graph = withHubs([{ id: "busy" }, ...ins.nodes, ...outs.nodes], [...ins.links, ...outs.links]);
    expect(roleOf(graph, "busy")).toEqual({ role: "Map of maps", reason: "Map of maps: linked from 30 notes, links to 9 notes" });
  });

  it("is Linked for any link, counting distinct neighbours and no link to itself", () => {
    const graph = withHubs(
      [{ id: "a" }, { id: "b" }],
      [
        { source: "a", target: "b", type: "links_to" },
        { source: "a", target: "b", type: "related" },
        { source: "a", target: "a", type: "links_to" },
      ],
    );
    expect(roleOf(graph, "a")).toEqual({ role: "Linked", reason: "Linked: links to 1 note" });
    expect(roleOf(graph, "b")).toEqual({ role: "Linked", reason: "Linked: linked from 1 note" });
  });

  it("is Unlinked with no links but structure: a folder, a tag, a canvas or a bookmark", () => {
    const graph = withHubs(
      [{ id: "stray" }, { id: "folder" }, { id: "tag" }, { id: "canvas" }],
      [
        { source: "folder", target: "stray", type: "contains" },
        { source: "stray", target: "tag", type: "tagged" },
        { source: "canvas", target: "stray", type: "on_canvas" },
        { source: "stray", target: "folder", type: "bookmarked" },
      ],
    );
    expect(roleOf(graph, "stray")).toEqual({ role: "Unlinked", reason: "Unlinked: no links" });
    expect(roleOf(graph, "folder")?.role).toBe("Unlinked");
  });
});

describe("role as a Graph fact", () => {
  /** One node of each role. */
  const graph = withHubs(
    [{ id: "moc", label: "Science MOC" }, { id: "stray" }, { id: "index", label: "Index", type: "map" }, { id: "m2", label: "Art map" }, { id: "m3", type: "moc" }],
    ["moc", "m2", "m3"].map((target) => ({ source: "index", target, type: "links_to" })),
  );

  it("gives each node its role, and the Inspector its reason", () => {
    const facts = workOutGraphFacts(graph, [ROLE_FACT]);
    expect(facts.of("index")).toEqual({ role: "Map of maps" });
    expect(facts.reasonOf("role", "index")).toBe("Map of maps: links to 3 notes, 3 of them maps");
    expect(facts.reasonOf("role", "nobody")).toBeUndefined();
  });

  it("groups by role as five Groups, in role order", () => {
    const entry = graphFactEntry(ROLE_FACT);
    const vocabulary: GroupingKeyVocabulary = { fields: [], relations: [], folder: null, algorithms: [], facts: [entry] };
    const resolved = resolveGroupingKeyWord("role", vocabulary);
    if (resolved.resolution !== "exact") throw new Error("role did not resolve");
    const facts = workOutGraphFacts(graph, [ROLE_FACT]);
    const membership = computeGroupingMembership({ ...graph, facts: [entry] }, [resolved.key], { fact: facts.valuesOf });
    expect(membership.groups.filter((group) => group.parentId === null).map((group) => group.label)).toEqual([...ROLES]);
  });

  it("takes no Bands: a role is no number", () => {
    const vocabulary: GroupingKeyVocabulary = { fields: [], relations: [], folder: null, algorithms: [], facts: [graphFactEntry(ROLE_FACT)] };
    expect(resolveGroupingKeyWord("role", vocabulary, { count: 4 })).toEqual({
      resolution: "unknown",
      message: "Only a number splits into Bands, and role is not one.",
    });
  });
});
