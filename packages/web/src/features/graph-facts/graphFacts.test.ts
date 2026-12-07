import { afterEach, describe, expect, it, vi } from "vitest";

import {
  graphFactDefinitions,
  graphFactsFor,
  graphFactText,
  LINKS_FACT,
  registerGraphFact,
  workOutGraphFacts,
  type GraphFact,
  type GraphFactsGraph,
} from "./graphFacts";
import { ROLE_FACT } from "./role";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";

/**
 * Graph facts (#216; CONTEXT.md "Graph fact"): fields worked out for each node from the Scene's
 * graph, in one seam, each only when something reads it. The first, for every Dataset, is a node's
 * number of links.
 */

const takeBacks: (() => void)[] = [];
afterEach(() => {
  for (const takeBack of takeBacks.splice(0)) takeBack();
  vi.restoreAllMocks();
});

/** a-b twice (two relations), b-c, c to itself; d alone. */
const graph: GraphFactsGraph = {
  nodes: ["a", "b", "c", "d"].map((id) => ({ id, label: id.toUpperCase(), type: "file", properties: {} })),
  links: [
    { source: "a", target: "b", type: "imports" },
    { source: "b", target: "a", type: "calls" },
    { source: "b", target: "c", type: "imports" },
    { source: "c", target: "c", type: "calls" },
  ],
};

/** A made-up fact a Connector's pack might declare: whether a node links to itself. */
const loops: GraphFact = {
  name: "links to itself",
  kind: "yes-or-no",
  hint: "whether a node links to itself",
  workOut: (input) => new Map(input.nodes.map((node) => [node.id, input.links.some((link) => link.source === node.id && link.target === node.id)])),
};

/** A pack's fact written for its own Datasets, which throws on any other node. */
const fragile: GraphFact = {
  name: "peel layer",
  kind: "number",
  hint: "how deep a part sits",
  workOut: (input) => new Map(input.nodes.map((node) => [node.id, (node.properties as { layer: { depth: number } }).layer.depth])),
};

describe("a node's number of links, every Dataset's first Graph fact", () => {
  it("counts each link a node is at either end of, once: parallel links each, a link to itself once, none as 0", () => {
    const facts = workOutGraphFacts(graph);
    expect(["a", "b", "c", "d"].map((id) => facts.of(id)?.["number of links"])).toEqual([2, 3, 2, 0]);
  });

  it("is a number called number of links, with its words for the key menu and the Inspector", () => {
    expect(LINKS_FACT).toMatchObject({ name: "number of links", kind: "number", hint: "how many links each node has" });
    expect(graphFactDefinitions()).toEqual([LINKS_FACT, ROLE_FACT]);
  });

  it("is a fact of its own: a node's own links field neither hides it nor is covered by it", () => {
    const own: GraphFactsGraph = {
      nodes: [
        { id: "a", properties: { links: ["https://example.org/a", "https://example.org/b"] } },
        { id: "b", properties: { links: 400 } },
      ],
      links: [{ source: "a", target: "b" }],
    };
    const facts = workOutGraphFacts(own);
    expect(facts.of("a")).toMatchObject({ "number of links": 1 });
    expect(facts.of("b")).toMatchObject({ "number of links": 1 });
  });
});

describe("workOutGraphFacts", () => {
  it("works a fact out only when it is read, once, and every fact of one graph reads the same graph object", () => {
    const seen: GraphFactsGraph[] = [];
    const counted: GraphFact = { ...loops, workOut: (input) => (seen.push(input), loops.workOut(input)) };
    const read = vi.fn(() => graph);
    const facts = workOutGraphFacts(read, [LINKS_FACT, counted]);
    // Listing the facts works nothing out, and reads no graph.
    expect(facts.facts.map((fact) => fact.name)).toEqual(["number of links", "links to itself"]);
    expect(read).not.toHaveBeenCalled();
    expect(facts.valuesOf("number of links").get("b")).toBe(3);
    expect(seen).toHaveLength(0);
    expect(facts.of("c")).toMatchObject({ "number of links": 2, "links to itself": true });
    facts.of("a");
    facts.valuesOf("links to itself");
    expect(seen).toEqual([graph]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("keeps only values of the fact's own kind", () => {
    const sloppy: GraphFact = {
      name: "size",
      kind: "number",
      hint: "a made-up size",
      workOut: () =>
        new Map<string, number | boolean>([
          ["a", 3],
          ["b", Number.NaN],
          ["c", true],
        ]),
    };
    const facts = workOutGraphFacts(graph, [sloppy]);
    expect(facts.of("a")).toEqual({ size: 3 });
    expect(facts.of("b")).toBeUndefined();
    expect(facts.of("c")).toBeUndefined();
  });

  it("leaves out a fact that throws, for that graph, says so in development, and keeps every other fact", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const facts = workOutGraphFacts(graph, [LINKS_FACT, fragile]);
    expect(facts.valuesOf("peel layer").size).toBe(0);
    expect(facts.of("b")).toMatchObject({ "number of links": 3 });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toMatch(/"peel layer"/);
    // Read again, it is not tried again.
    facts.valuesOf("peel layer");
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("reads a yes or no as yes or no, and a number short", () => {
    expect(graphFactText(true)).toBe("yes");
    expect(graphFactText(false)).toBe("no");
    expect(graphFactText(7)).toBe("7");
    expect(graphFactText(0.1 + 0.2)).toBe("0.3");
    expect(graphFactText(1234567)).toBe("1234567");
  });
});

describe("a Connector's own Graph facts", () => {
  it("join the built-in ones once registered, and leave when taken back", () => {
    takeBacks.push(registerGraphFact(loops));
    expect(graphFactDefinitions().map((fact) => fact.name)).toEqual(["number of links", "role", "links to itself"]);
    const facts = workOutGraphFacts(graph);
    expect(facts.of("c")).toMatchObject({ "number of links": 2, "links to itself": true });
    expect(facts.of("a")).toMatchObject({ "number of links": 2, "links to itself": false });
    takeBacks.pop()!();
    expect(graphFactDefinitions()).toEqual([LINKS_FACT, ROLE_FACT]);
  });

  it("registers once however often, and either take-back takes it", () => {
    const first = registerGraphFact(loops);
    const second = registerGraphFact(loops);
    expect(graphFactDefinitions().filter((fact) => fact.name === "links to itself")).toHaveLength(1);
    first();
    expect(graphFactDefinitions()).toEqual([LINKS_FACT, ROLE_FACT]);
    second();
    expect(graphFactDefinitions()).toEqual([LINKS_FACT, ROLE_FACT]);
  });

  it("cannot take a built-in fact's name, nor a name the grammar could not read as plain words", () => {
    expect(() => registerGraphFact({ ...loops, name: "number of links" })).toThrow(/built in/);
    for (const name of ["", " links", "links ", 'a "quoted" name', "a [scope]", "a=b", "two  spaces"]) {
      expect(() => registerGraphFact({ ...loops, name })).toThrow(/plain words/);
    }
    expect(graphFactDefinitions()).toEqual([LINKS_FACT, ROLE_FACT]);
  });
});

type Brain = ReturnType<typeof createGraphologyBrain>;
const addNode = (brain: Brain, id: string) =>
  brain.mutate.addNode(id, { id, label: id, type: "file", active: true, properties: { sourceId: "d1" } });
const addLink = (brain: Brain, key: string, source: string, target: string) =>
  brain.mutate.addEdge(key, source, target, { id: key, source, target, type: "imports" });

describe("graphFactsFor: the Scene's Graph facts", () => {
  it("are worked out on load, from the graph the brain holds", () => {
    const brain = createGraphologyBrain();
    for (const id of ["a", "b", "c"]) addNode(brain, id);
    addLink(brain, "ab", "a", "b");
    addLink(brain, "ac", "a", "c");
    expect(graphFactsFor(brain).of("a")).toMatchObject({ "number of links": 2 });
    expect(graphFactsFor(brain).of("b")).toMatchObject({ "number of links": 1 });
  });

  it("are worked out again when the graph changes, and kept while it does not", () => {
    const brain = createGraphologyBrain();
    for (const id of ["a", "b", "c"]) addNode(brain, id);
    addLink(brain, "ab", "a", "b");
    const first = graphFactsFor(brain);
    expect(graphFactsFor(brain)).toBe(first);
    // A paint is not a change of the graph.
    brain.mutate.updateNodeAttribute("a", "isHovered", true);
    expect(graphFactsFor(brain)).toBe(first);
    addLink(brain, "bc", "b", "c");
    expect(graphFactsFor(brain).of("b")).toMatchObject({ "number of links": 2 });
    brain.mutate.dropNode("c");
    expect(graphFactsFor(brain).of("b")).toMatchObject({ "number of links": 1 });
    expect(graphFactsFor(brain).of("c")).toBeUndefined();
  });

  it("read the graph a caller already copied from the brain, when it is the first to ask", () => {
    const brain = createGraphologyBrain();
    for (const id of ["a", "b"]) addNode(brain, id);
    addLink(brain, "ab", "a", "b");
    const copy: GraphFactsGraph = { nodes: [{ id: "a" }, { id: "b" }], links: [{ source: "a", target: "b" }] };
    const seen: GraphFactsGraph[] = [];
    takeBacks.push(registerGraphFact({ ...loops, workOut: (input) => (seen.push(input), loops.workOut(input)) }));
    graphFactsFor(brain, copy).valuesOf("links to itself");
    expect(seen).toEqual([copy]);
  });

  it("are worked out again when a Connector's facts are registered", () => {
    const brain = createGraphologyBrain();
    addNode(brain, "a");
    addLink(brain, "aa", "a", "a");
    expect(graphFactsFor(brain).of("a")).toMatchObject({ "number of links": 1 });
    takeBacks.push(registerGraphFact(loops));
    expect(graphFactsFor(brain).of("a")).toMatchObject({ "number of links": 1, "links to itself": true });
  });

  it("write nothing on the brain: a node keeps only what it was given", () => {
    const brain = createGraphologyBrain();
    for (const id of ["a", "b"]) addNode(brain, id);
    addLink(brain, "ab", "a", "b");
    const before = JSON.stringify(brain.graph.getNodeAttributes("a"));
    const version = brain.topologyVersion;
    graphFactsFor(brain).of("a");
    expect(JSON.stringify(brain.graph.getNodeAttributes("a"))).toBe(before);
    expect(brain.topologyVersion).toBe(version);
  });
});
