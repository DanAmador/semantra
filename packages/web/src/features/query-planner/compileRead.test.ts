import type { PlanStep } from "@semantra/core/api";
import { describe, expect, it } from "vitest";

import { compilePlan, type PlanCompileContext } from "./compilePlan";
import { sceneRankSource, type RankedAnswer } from "./compileRank";

/**
 * A small vault: two projects with a folder each under one parent, a tag, and one note that links
 * across. How the projects are connected is that note, never the parent folder.
 */
const node = (id: string, type: string, properties: Record<string, unknown> = {}) => ({ id, label: id, type, properties });
const nodes = [
  node("all", "folder"),
  node("hub", "folder"),
  node("app", "folder"),
  node("hub-tag", "tag"),
  node("queue", "note", { project: "hub", votes: 3 }),
  node("landing", "note", { project: "hub", votes: 1 }),
  node("bridge", "note", { project: "app", votes: 9 }),
  node("panel", "note", { project: "app", votes: 2 }),
];
const link = (source: string, target: string, type: string) => ({ source, target, type });
const links = [
  link("all", "hub", "contains"),
  link("all", "app", "contains"),
  link("hub", "queue", "contains"),
  link("hub", "landing", "contains"),
  link("app", "bridge", "contains"),
  link("app", "panel", "contains"),
  link("queue", "hub-tag", "tagged"),
  link("landing", "queue", "links_to"),
  link("bridge", "landing", "links_to"),
  link("panel", "bridge", "links_to"),
];
const plain = sceneRankSource(nodes, links);
const source = {
  ...plain,
  rules: { importance: { each: "links", measure: "links", chainRelations: ["links_to"] }, containment: new Map([["contains", "source"]]) } as never,
  search: (words: string, limit: number) => ["queue", "landing"].filter((id) => words.includes(id)).map(plain.graph.indexOf).slice(0, limit),
};
const context: PlanCompileContext = {
  nodes,
  kinds: ["folder", "tag", "note"],
  fields: ["project", "votes"],
  relations: ["contains", "tagged", "links_to"],
  selectedNodeIds: [],
  groups: [],
  rankSources: [source],
};
const entity = (label: string, id?: string) => ({ op: "entity" as const, label, ...(id ? { id } : {}) });
const compile = (step: PlanStep, extra: Partial<PlanCompileContext> = {}) => {
  const { steps, diagnostics } = compilePlan(
    { label: "", explanation: "", steps: [step], unresolved: [], warnings: [], suggestions: [] },
    { ...context, ...extra }
  );
  return { ranked: (steps[0] as { ranked?: RankedAnswer } | undefined)?.ranked, problems: diagnostics.map((diagnostic) => diagnostic.message) };
};
const stops = (ranked: RankedAnswer | undefined) => ranked?.chains.map((chain) => chain.stops.map((stop) => stop.id));

describe("a path between two folders", () => {
  it("goes through what their notes say, not through the folder above both", () => {
    const { ranked } = compile({ step: "path", from: entity("hub"), to: entity("app") });
    expect(stops(ranked)).toEqual([["hub", "landing", "bridge", "app"]]);
    expect(ranked!.chains[0]!.links.map((entry) => entry.relation)).toEqual(["contains", "links_to", "contains"]);
  });

  it("reads a tag the same way, and its name as a person says it", () => {
    const { ranked } = compile({ step: "path", from: entity("hub tag", "app"), to: entity("panel") });
    expect(stops(ranked)).toEqual([["hub-tag", "queue", "landing", "bridge", "panel"]]);
  });
});

/** The same vault once its text was read: words find what a note says, not only what it is called. */
const said: Record<string, string> = {
  queue: "the queue of tickets",
  landing: "work lands, billing waits",
  bridge: "codex and billing on the panel",
  panel: "the panel shows codex",
};
const read = {
  ...source,
  readsText: () => true,
  search: (words: string, limit: number) =>
    Object.entries(said)
      .map(([id, text]) => [id, words.split(" ").filter((word) => text.includes(word)).length] as const)
      .filter(([, hits]) => hits > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => plain.graph.indexOf(id))
      .slice(0, limit),
};
const withText: Partial<PlanCompileContext> = { rankSources: [read] };

describe("a path between two topics", () => {
  it("starts from the notes about a name no note has, and says which are about both", () => {
    const { ranked } = compile({ step: "path", from: entity("codex"), to: entity("billing") }, withText);
    expect(ranked!.both?.map((stop) => stop.id)).toEqual(["bridge"]);
    expect(ranked!.about[0]!.id).toBe("bridge");
  });

  it("cuts a note's whole name back to the words the question says", () => {
    const from = entity("bridge", "bridge");
    const swapped = entity("codex panel layout", "panel");
    const { ranked } = compile({ step: "path", from, to: swapped }, { ...withText, prompt: "how does bridge relate to codex?" });
    expect(ranked!.both?.map((stop) => stop.id)).toEqual(["bridge"]);
    expect(stops(ranked)).toEqual([["bridge", "panel"]]);
  });

  it("starts from notes that say the topic in their name, when there are some", () => {
    const named = nodes.map((entry) => (entry.id === "landing" || entry.id === "queue" ? { ...entry, label: `Stripe ${entry.id}` } : entry));
    const graph = sceneRankSource(named, links).graph;
    const all = ["bridge", "panel", "landing", "queue"].map(graph.indexOf);
    const { ranked } = compile({ step: "path", from: entity("stripe"), to: entity("panel") }, { nodes: named, rankSources: [{ ...read, graph, search: () => all }] });
    expect(stops(ranked)).toEqual([["landing", "bridge", "panel"]]);
  });

  it("keeps a node of the last answer as it is", () => {
    const extra = { ...withText, prompt: "how does the first one reach billing?", earlierNodeIds: ["queue"] };
    const { ranked } = compile({ step: "path", from: entity("queue", "queue"), to: entity("billing") }, extra);
    expect(stops(ranked)?.[0]?.[0]).toBe("queue");
  });

  it("shows the notes about them when no chain of notes joins them", () => {
    const apart = { ...read, graph: sceneRankSource(nodes, links.filter((entry) => entry.type !== "links_to")).graph };
    const { ranked, problems } = compile({ step: "path", from: entity("tickets"), to: entity("codex") }, { rankSources: [apart] });
    expect(problems).toEqual([]);
    expect(ranked!.about.map((stop) => stop.id)).toEqual(["queue", "bridge", "panel"]);
  });
});

describe("a read step", () => {
  it("draws the notes its words find, with the links between them", () => {
    const { ranked } = compile({ step: "read", about: "queue landing" });
    expect(ranked!.about.map((stop) => stop.id)).toEqual(["queue", "landing"]);
    expect(ranked!.rows).toEqual([]);
    expect(stops(ranked)).toEqual([["queue", "landing"]]);
  });

  it("starts from the last answer's notes when the question is about it", () => {
    const { ranked } = compile({ step: "read", about: "queue", earlier: true }, { earlierNodeIds: ["panel", "gone"] });
    expect(ranked!.about.map((stop) => stop.id)).toEqual(["panel", "queue"]);
  });

  it("says so when nothing is about it", () => {
    expect(compile({ step: "read", about: "whales" }).problems).toEqual(["No note here is about whales."]);
  });
});

describe("a ranking kept to a part", () => {
  const rows = (scope: PlanStep["scope"]) =>
    compile({ step: "rank", rankBy: "field", field: "votes", kind: "note", scope }).ranked?.rows.map((row) => row.id);
  it("keeps to what a folder holds", () => expect(rows(entity("hub"))).toEqual(["queue", "landing"]));
  it("keeps to the notes about a topic, and says so when there are none", () => {
    const step = { step: "rank", rankBy: "field", field: "votes", kind: "note" } as const;
    expect(compile({ ...step, about: "codex" }, withText).ranked?.rows.map((row) => row.id)).toEqual(["bridge", "panel"]);
    expect(compile({ ...step, about: "whales" }, withText).problems).toEqual(["Nothing here is about whales."]);
  });
  it("keeps to a field's value", () => {
    expect(rows({ op: "where", field: "project", value: "app" })).toEqual(["bridge", "panel"]);
    expect(rows({ op: "where", field: "votes", cmp: ">", value: "2" })).toEqual(["bridge", "queue"]);
  });
});
