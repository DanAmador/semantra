import { readFileSync } from "node:fs";

import { readGraphFiles } from "@semantra/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { groupingMembershipFor, groupingVocabularyFor } from "./activeGroupings";
import { groupingGraphInputOf } from "./brainGroupingInput";
import { computeGroupingMembership, type GroupingGraphInput } from "./groupingMembership";
import { groupingKeyVocabulary } from "./groupingVocabulary";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { GroupingKey } from "@/entities/query/model/grouping";
import { LINKS_FACT, registerGraphFact, workOutGraphFacts, type GraphFact } from "@/features/graph-facts/graphFacts";

/**
 * A Graph fact groups by its own keys (#216): a number in Bands (`group by number of links in 4
 * bands`, a `number` key over `{ of: "fact" }`), yes or no in two Groups (a `fact` key). It is no
 * field, so a Dataset's own `links` field stays a field. The key vocabulary lists the facts there
 * are; each is worked out only when a key reads it, from the Grouping's own input.
 */

const takeBacks: (() => void)[] = [];
afterEach(() => {
  for (const takeBack of takeBacks.splice(0)) takeBack();
  vi.restoreAllMocks();
});

const numberOfLinks = (count?: number): GroupingKey => ({
  kind: "number",
  number: { of: "fact", fact: "number of links" },
  ...(count ? { bands: { count } } : {}),
});
const ownLinksField: GroupingKey = { kind: "number", number: { of: "field", field: "links" } };
const folder: GroupingKey = { kind: "folder" };

type Brain = ReturnType<typeof createGraphologyBrain>;
const addNode = (brain: Brain, id: string, properties: Record<string, unknown> = {}, sourceId = "d1") =>
  brain.mutate.addNode(id, {
    id,
    label: id,
    type: "file",
    active: true,
    properties: { sourceId, source_file: `src/${id}.ts`, ...properties },
  });
const addLink = (brain: Brain, key: string, source: string, target: string) =>
  brain.mutate.addEdge(key, source, target, { id: key, source, target, type: "imports" });

/** A hub with five spokes, a pair, and one node alone: 5 links, 1 (seven nodes), 0. */
const starBrain = () => {
  const brain = createGraphologyBrain();
  for (const id of ["hub", "s1", "s2", "s3", "s4", "s5", "p", "q", "alone"]) addNode(brain, id);
  for (const spoke of ["s1", "s2", "s3", "s4", "s5"]) addLink(brain, `hub-${spoke}`, "hub", spoke);
  addLink(brain, "p-q", "p", "q");
  return brain;
};

const labelsAndSizes = (brain: Brain, key: GroupingKey) =>
  groupingMembershipFor(brain, { keys: [key] }).membership.groups.map((group) => [group.label, group.memberCount]);

/** A made-up fact that counts how often it is worked out. */
const counting = () => {
  const calls: unknown[] = [];
  const fact: GraphFact = {
    name: "loose",
    kind: "yes-or-no",
    hint: "whether a node has no links",
    workOut: (graph) => {
      calls.push(graph);
      const linked = new Set(graph.links.flatMap((link) => [link.source, link.target]));
      return new Map(graph.nodes.map((node) => [node.id, !linked.has(node.id)]));
    },
  };
  return { fact, calls };
};

describe("the Grouping's input lists the facts there are, and works none out", () => {
  it("names every fact for the key vocabulary, and leaves the nodes as the files gave them", () => {
    const { fact, calls } = counting();
    takeBacks.push(registerGraphFact(fact));
    const input = groupingGraphInputOf(starBrain());
    expect(input.facts).toEqual([
      { fact: "number of links", kind: "number", hint: "how many links each node has" },
      { fact: "role", kind: "category", hint: "each node's place in the graph", categories: ["Hub", "Map of maps", "Map", "Linked", "Unlinked"] },
      { fact: "loose", kind: "yes-or-no", hint: "whether a node has no links" },
    ]);
    expect(input.nodes.find((node) => node.id === "hub")?.properties).toEqual({ sourceId: "d1", source_file: "src/hub.ts" });
    expect(calls).toHaveLength(0);
  });

  it("lists none for an empty Scene", () => {
    expect(groupingGraphInputOf(createGraphologyBrain()).facts).toBeUndefined();
  });
});

describe("a number Graph fact groups in Bands", () => {
  it("group by number of links in 4 bands: Bands of each node's number of links, named by whole values", () => {
    const brain = starBrain();
    const { membership: result } = groupingMembershipFor(brain, { keys: [numberOfLinks()] });
    expect(result.unavailable).toBeUndefined();
    expect(result.groups.map((group) => [group.label, group.memberCount])).toEqual([
      ["0 to 1", 8],
      ["4 to 5", 1],
    ]);
    expect(result.membership.get("hub")).toEqual(["fact:number of links=of4:3"]);
    expect(result.membership.get("alone")).toEqual(["fact:number of links=of4:0"]);
    expect(result.membership.size).toBe(9);
  });

  it("is grouped again when the graph changes", () => {
    const brain = starBrain();
    const spec = { keys: [numberOfLinks(2)] };
    expect(groupingMembershipFor(brain, spec).membership.membership.get("p")).toEqual(["fact:number of links=of2:0"]);
    for (const other of ["s1", "s2", "s3", "s4", "s5", "alone"]) addLink(brain, `p-${other}`, "p", other);
    // p now has 7 links, more than the hub's 5.
    expect(groupingMembershipFor(brain, spec).membership.membership.get("p")).toEqual(["fact:number of links=of2:1"]);
  });

  it("splits the Graphify sample's 393 nodes by their links, 0 to 21, in four Bands of whole values", () => {
    const json = JSON.parse(
      readFileSync(new URL("../../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url), "utf8")
    );
    const sample = readGraphFiles([{ name: "graph.json", json }]).result.payload as GroupingGraphInput;
    const facts = workOutGraphFacts(sample);
    const { groups, membership } = computeGroupingMembership(sample, [numberOfLinks()], { fact: facts.valuesOf });
    expect(groups.map((group) => [group.label, group.memberCount])).toEqual([
      ["0 to 5", 358],
      ["6 to 10", 27],
      ["11 to 15", 4],
      ["16 to 21", 4],
    ]);
    expect(groups.every((group) => group.tone?.ramp === "one-hue" && !group.other)).toBe(true);
    expect(membership.size).toBe(393);
  });
});

describe("a Dataset's own links field stays a field beside the fact", () => {
  it("a bookmarks file whose pages carry their links as URLs still has the number of links", () => {
    const brain = createGraphologyBrain();
    for (let index = 0; index < 6; index += 1) {
      addNode(brain, `p${index}`, { links: index % 2 ? `https://example.org/${index}` : [`https://a/${index}`, `https://b/${index}`] }, "bookmarks");
    }
    for (let index = 1; index < 6; index += 1) addLink(brain, `l${index}`, "p0", `p${index}`);
    expect(groupingVocabularyFor(brain).facts?.map((entry) => entry.fact)).toEqual(["number of links", "role"]);
    expect(labelsAndSizes(brain, numberOfLinks())).toEqual([
      ["1", 5],
      ["4 to 5", 1],
    ]);
  });

  it("a crawl's own links (a number from its file) and the Scene's number of links are two keys, each its own numbers", () => {
    const brain = createGraphologyBrain();
    // A crawl Dataset: each page's own links is how many links it had on the web.
    for (let index = 0; index < 4; index += 1) addNode(brain, `a${index}`, { links: 100 * (index + 1) }, "crawl");
    // A code Dataset with no such field.
    for (let index = 0; index < 4; index += 1) addNode(brain, `b${index}`, {}, "code");
    addLink(brain, "b0b1", "b0", "b1");
    addLink(brain, "b0b2", "b0", "b2");
    addLink(brain, "a0b3", "a0", "b3");
    // The file's field: the crawl's numbers, and the code nodes in no value.
    expect(labelsAndSizes(brain, ownLinksField)).toEqual([
      ["100 to 174", 1],
      ["175 to 249", 1],
      ["250 to 324", 1],
      ["325 to 400", 1],
      ["no value", 4],
    ]);
    // The fact: every node's links in the Scene. a0 has one, whatever its file says.
    expect(labelsAndSizes(brain, numberOfLinks())).toEqual([
      ["0", 3],
      ["1", 4],
      ["2", 1],
    ]);
    const { membership } = groupingMembershipFor(brain, { keys: [numberOfLinks()] });
    expect(membership.membership.get("a0")).toEqual(membership.membership.get("b3"));
  });
});

describe("a yes or no Graph fact groups in two", () => {
  it("one Group for yes and one for no, however small, by its own key", () => {
    takeBacks.push(registerGraphFact(counting().fact));
    const brain = starBrain();
    const { membership: result } = groupingMembershipFor(brain, { keys: [{ kind: "fact", fact: "loose" }] });
    expect(result.groups.map((group) => [group.label, group.memberCount, group.other])).toEqual([
      ["no", 8, false],
      // One node: under the size floor, still its own Group.
      ["yes", 1, false],
    ]);
  });

  it("a field of the same name as a fact stays a field, and folds as a field does", () => {
    takeBacks.push(registerGraphFact(counting().fact));
    const brain = starBrain();
    brain.mutate.updateNodeAttribute("hub", "properties", { sourceId: "d1", source_file: "src/hub.ts", loose: "tight" });
    brain.mutate.updateNodeAttribute("p", "properties", { sourceId: "d1", source_file: "src/p.ts", loose: "slack" });
    // Two values, each on one node: both fold into "other", as any field's small Groups do.
    expect(labelsAndSizes(brain, { kind: "field", field: "loose" })).toEqual([["other", 2]]);
  });
});

describe("Graph facts are worked out only when read", () => {
  it("a folder Grouping and the key vocabulary work no fact out; a key over one works out that one alone", () => {
    const { fact, calls } = counting();
    takeBacks.push(registerGraphFact(fact));
    const links = vi.spyOn(LINKS_FACT, "workOut");
    const brain = starBrain();
    groupingVocabularyFor(brain);
    groupingMembershipFor(brain, { keys: [folder] });
    expect(links).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
    groupingMembershipFor(brain, { keys: [numberOfLinks()] });
    groupingMembershipFor(brain, { keys: [numberOfLinks(2)] });
    expect(links).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(0);
  });

  it("reads the Grouping's own input, so the brain's graph is read once for a Grouping over a fact", () => {
    const brain = starBrain();
    const nodes = vi.spyOn(brain.graph, "forEachNode");
    const links = vi.spyOn(brain.graph, "forEachEdge");
    groupingMembershipFor(brain, { keys: [numberOfLinks()] });
    expect(nodes).toHaveBeenCalledTimes(1);
    expect(links).toHaveBeenCalledTimes(1);
  });
});

describe("a Connector's fact that throws", () => {
  const throwing: GraphFact = {
    name: "peel layer",
    kind: "number",
    hint: "how deep a part sits",
    workOut: (graph) => new Map(graph.nodes.map((node) => [node.id, (node.properties as { layer: { depth: number } }).layer.depth])),
  };

  it("breaks no other Grouping: folder, the key vocabulary and the number of links run as before, its own key makes no Group", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    takeBacks.push(registerGraphFact(throwing));
    const brain = starBrain();
    expect(groupingVocabularyFor(brain).facts?.map((entry) => entry.fact)).toEqual(["number of links", "role", "peel layer"]);
    expect(groupingMembershipFor(brain, { keys: [folder] }).membership.groups.length).toBeGreaterThan(0);
    expect(labelsAndSizes(brain, numberOfLinks())).toEqual([
      ["0 to 1", 8],
      ["4 to 5", 1],
    ]);
    expect(labelsAndSizes(brain, { kind: "number", number: { of: "fact", fact: "peel layer" } })).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("the key vocabulary's Graph facts", () => {
  it("are what the input lists, and none for an input without them", () => {
    const entry = { fact: "number of links", kind: "number" as const, hint: "how many links each node has" };
    expect(groupingKeyVocabulary({ nodes: [{ id: "a" }], links: [], facts: [entry] }).facts).toEqual([entry]);
    expect(groupingKeyVocabulary({ nodes: [{ id: "a" }], links: [] }).facts).toBeUndefined();
  });

  it("take in a Connector's fact registered after the Scene was read, with no change to the graph", () => {
    const brain = starBrain();
    expect(groupingVocabularyFor(brain).facts?.map((entry) => entry.fact)).toEqual(["number of links", "role"]);
    takeBacks.push(registerGraphFact(counting().fact));
    expect(groupingVocabularyFor(brain).facts?.map((entry) => entry.fact)).toEqual(["number of links", "role", "loose"]);
    expect(labelsAndSizes(brain, { kind: "fact", fact: "loose" }).map(([label]) => label)).toEqual(["no", "yes"]);
  });
});
