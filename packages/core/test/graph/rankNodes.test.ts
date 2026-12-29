import { describe, expect, it } from "vitest";

import { countDependents, findRoutes, joinNodes, rankNodes, type RankGraph, type RankRules } from "../../src/graph/index/rankNodes";

interface Node { [property: string]: unknown; id: string; kind?: string }
type Link = [from: string, relation: string, to: string];

const graphOf = (nodes: readonly Node[], links: readonly Link[]): RankGraph => ({
  nodeCount: nodes.length,
  id: (node) => nodes[node]!.id,
  indexOf: (id) => nodes.findIndex((node) => node.id === id),
  label: (node) => nodes[node]!.id,
  kind: (node) => nodes[node]!.kind ?? null,
  property: (node, name) => nodes[node]![name],
  forEachLink: (node, way, visit) => {
    for (const [from, relation, to] of links) {
      const [here, other] = way === "out" ? [from, to] : [to, from];
      if (here === nodes[node]!.id) visit(nodes.findIndex((candidate) => candidate.id === other), relation);
    }
  },
});

const ids = (graph: RankGraph, rows: readonly { node: number }[]) => rows.map((row) => graph.id(row.node));

describe("rankNodes", () => {
  const people = graphOf(
    ["a", "b", "c", "d"].map((id) => ({ id })),
    [["b", "cites", "a"], ["c", "cites", "a"], ["d", "cites", "c"]],
  );

  it("ranks by links coming in when a file declares nothing, and names that measure", () => {
    const ranking = rankNodes(people, { by: "important", limit: 2 });
    expect(ids(people, ranking.rows)).toEqual(["a", "c"]);
    expect(ranking.rows.map((row) => row.value)).toEqual([2, 1]);
    expect(ranking).toMatchObject({ total: 4, measure: "how many links point to it" });
  });

  it("counts everything that rests on a node through others, a cycle once", () => {
    const uses = new Set(["cites"]);
    expect(countDependents(people, 0, uses)).toBe(3);
    const cycle = graphOf([{ id: "x" }, { id: "y" }, { id: "z" }], [["x", "cites", "y"], ["y", "cites", "z"], ["z", "cites", "x"]]);
    expect(countDependents(cycle, 0, uses)).toBe(2);
    expect(countDependents(people, 0, new Set(["other"]))).toBe(0);
  });

  const words = { each: "rest on it", measure: "how much rests on it" };
  const known: RankRules = {
    importance: { known: { ...words, property: "wiki", relations: ["uses"], maxSteps: 3, skipMostUsed: 0 } },
  };

  it("ranks only the nodes people know, and falls back to links, saying so, when there are too few", () => {
    // A lemma everyone uses and nobody has heard of, over six named results in a row.
    const named = [1, 2, 3, 4, 5, 6].map((at) => ({ id: `n${at}`, wiki: `Q${at}` }));
    const links: Link[] = [2, 3, 4, 5, 6].map((at): Link => [`n${at}`, "uses", `n${at - 1}`]);
    links.push(...named.map((node): Link => [node.id, "uses", "lemma"]));
    const graph = graphOf([{ id: "lemma" }, ...named], links);
    const ranking = rankNodes(graph, { by: "important", limit: 3 }, known);
    expect(ids(graph, ranking.rows)).toEqual(["n1", "n2", "n3"]);
    expect(ranking).toMatchObject({ measure: "how much rests on it", total: 6 });
    expect(ranking.rows[0]!.value).toBe(5);

    const few = graphOf([{ id: "lemma" }, ...named.slice(0, 2)], [["n1", "uses", "lemma"], ["n2", "uses", "lemma"]]);
    const fallback = rankNodes(few, { by: "important", limit: 1 }, known);
    expect(ids(few, fallback.rows)).toEqual(["lemma"]);
    expect(fallback.measure).toBe("how many links point to it");
  });

  it("uses a number the file holds, for the kind asked for", () => {
    const graph = graphOf(
      [{ id: "t1", kind: "T", rest: 5 }, { id: "t2", kind: "T", rest: 9 }, { id: "c", kind: "C", rest: 99 }],
      [],
    );
    const ranking = rankNodes(graph, { by: "important", kind: "T", limit: 5 }, { importance: { stored: [{ ...words, property: "rest" }] } });
    expect(ids(graph, ranking.rows)).toEqual(["t2", "t1"]);
    expect(ranking.measure).toBe("how much rests on it");
  });

  it("counts a kind inside a node at any depth, and beside a node that holds nothing", () => {
    const graph = graphOf(
      [{ id: "math", kind: "Area" }, { id: "algebra", kind: "Area" }, { id: "lonely", kind: "Area" }, { id: "t1", kind: "T" }, { id: "t2", kind: "T" }],
      [["algebra", "part of", "math"], ["t1", "part of", "algebra"], ["t2", "part of", "math"], ["t2", "names", "lonely"]],
    );
    const ranking = rankNodes(
      graph,
      { by: "count", countKind: "T", kind: "Area", limit: 5 },
      { containment: new Map([["part of", "target"]]) },
    );
    expect(ranking.rows.map((row) => [graph.id(row.node), row.value])).toEqual([["math", 2], ["algebra", 1], ["lonely", 1]]);
  });

  it("lists what a node rests on, nearest first, and never what rests on it", () => {
    const ranking = rankNodes(people, { by: "important", restsOn: 3, limit: 5 });
    expect(ranking.rows.map((row) => [people.id(row.node), row.value])).toEqual([["c", 1], ["a", 2]]);
    expect(ranking.measure).toBe("how close it is to d");
  });
});

describe("joinNodes", () => {
  it("joins three through a shared middle, keeps each link's own direction, and leaves the fourth apart", () => {
    const graph = graphOf(
      ["a", "b", "c", "far", "both", "x", "y"].map((id) => ({ id })),
      // `x` and `y` also join a and b, by a longer way.
      [["both", "uses", "a"], ["both", "uses", "b"], ["both", "uses", "c"], ["x", "uses", "a"], ["y", "uses", "x"], ["y", "uses", "b"]],
    );
    const { chains, apart } = joinNodes(graph, [0, 1, 2, 3]);
    expect(chains.map((chain) => ids(graph, chain.nodes.map((node) => ({ node }))))).toEqual([["a", "both", "b"], ["both", "c"]]);
    expect(chains[0]!.links).toEqual([
      { from: 4, to: 0, relation: "uses" },
      { from: 4, to: 1, relation: "uses" },
    ]);
    expect(ids(graph, apart.map((node) => ({ node })))).toEqual(["far"]);
  });

  it("never walks containment, or further than the limit", () => {
    const row = ["a", "1", "2", "3", "4", "b"];
    const long = graphOf(row.map((id) => ({ id })), row.slice(1).map((id, at): Link => [row[at]!, "uses", id]));
    expect(joinNodes(long, [0, 5]).apart).toEqual([0, 5]);
    expect(joinNodes(long, [0, 5], {}, 5).apart).toEqual([]);
    const held = graphOf([{ id: "a" }, { id: "b" }, { id: "folder" }], [["a", "in", "folder"], ["b", "in", "folder"]]);
    expect(joinNodes(held, [0, 1], { containment: new Map([["in", "target"]]) }).chains).toEqual([]);
  });

  it("joins known nodes through the unnamed ones between them, in order", () => {
    const graph = graphOf(
      [{ id: "top", wiki: "Q1" }, { id: "l1" }, { id: "l2" }, { id: "base", wiki: "Q2" }],
      [["top", "uses", "l1"], ["l1", "uses", "l2"], ["l2", "uses", "base"]],
    );
    const rules: RankRules = { importance: { known: { property: "wiki", relations: ["uses"], maxSteps: 3, skipMostUsed: 0, each: "", measure: "" } } };
    // Backwards on purpose: the chain runs from the base up, the link still says who rests on whom.
    expect(joinNodes(graph, [3, 0], rules).chains).toEqual([{ nodes: [3, 2, 1, 0], links: [{ from: 0, to: 3, relation: "rests on" }] }]);
  });
});

describe("findRoutes", () => {
  it("starts at the node that costs least, though another is nearer", () => {
    const graph = graphOf(
      ["near", "right", "middle", "end"].map((id) => ({ id })),
      [["near", "links", "end"], ["right", "links", "middle"], ["middle", "links", "end"]],
    );
    const [near, right, , end] = [0, 1, 2, 3];
    const starts = (endCost?: (node: number) => number) =>
      graph.id(findRoutes(graph, [near!, right!], [end!], {}, endCost ? { endCost } : {})[0]!.nodes[0]!);
    expect(starts()).toBe("near");
    expect(starts((node) => (node === near ? 5 : 0))).toBe("right");
  });
});
