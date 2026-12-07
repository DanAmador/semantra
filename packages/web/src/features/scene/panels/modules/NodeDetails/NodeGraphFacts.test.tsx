// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { NodeGraphFacts } from "./NodeGraphFacts";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { registerGraphFact, type GraphFact } from "@/features/graph-facts/graphFacts";

/** The Inspector shows a node's Graph facts (#216) beside its own fields, worked out from the graph. */

const takeBacks: (() => void)[] = [];
afterEach(() => {
  cleanup();
  for (const takeBack of takeBacks.splice(0)) takeBack();
});

type Brain = ReturnType<typeof createGraphologyBrain>;
const addNode = (brain: Brain, id: string, properties: Record<string, unknown> = {}) =>
  brain.mutate.addNode(id, { id, label: id, type: "file", active: true, properties: { sourceId: "d1", ...properties } });
const addLink = (brain: Brain, key: string, source: string, target: string) =>
  brain.mutate.addEdge(key, source, target, { id: key, source, target, type: "imports" });

const sceneOf = () => {
  const brain = createGraphologyBrain();
  for (const id of ["a", "b", "c"]) addNode(brain, id);
  addLink(brain, "ab", "a", "b");
  addLink(brain, "ac", "a", "c");
  useGraphStore.setState({ brain });
  return brain;
};

const factRows = () =>
  within(screen.getByRole("region", { name: "Graph facts" }))
    .getAllByRole("term")
    .map((term) => [term.textContent, term.nextElementSibling?.textContent]);

describe("the Inspector's Graph facts", () => {
  it("lists each of the node's facts with its value, and says where they come from", () => {
    sceneOf();
    render(<NodeGraphFacts nodeId="a" />);
    // The role shows its reason in place of the bare value.
    expect(factRows()).toEqual([
      ["number of links", "2"],
      ["role", "Hub: one of the 3 notes with the most links, links to 2 notes"],
    ]);
    expect(screen.getByText("number of links").closest("div")?.getAttribute("title")).toBe("how many links each node has");
    expect(screen.getByText("Worked out from the graph, not read from a file.")).toBeTruthy();
  });

  it("is read again when the graph changes", () => {
    const brain = sceneOf();
    render(<NodeGraphFacts nodeId="b" />);
    expect(factRows()[0]).toEqual(["number of links", "1"]);
    act(() => {
      addLink(brain, "bc", "b", "c");
    });
    expect(factRows()[0]).toEqual(["number of links", "2"]);
  });

  it("shows a Connector's own facts too, yes or no in words", () => {
    const linksToItself: GraphFact = {
      name: "links to itself",
      kind: "yes-or-no",
      hint: "whether a node links to itself",
      workOut: (graph) => new Map(graph.nodes.map((node) => [node.id, false])),
    };
    takeBacks.push(registerGraphFact(linksToItself));
    sceneOf();
    render(<NodeGraphFacts nodeId="c" />);
    expect(factRows()).toEqual([
      ["number of links", "1"],
      ["role", "Hub: one of the 3 notes with the most links, linked from 1 note"],
      ["links to itself", "no"],
    ]);
  });

  it("always shows the fact, whatever fields the node's file gave it: a links field is no number of links", () => {
    const brain = sceneOf();
    brain.mutate.updateNodeAttribute("a", "properties", { sourceId: "d1", links: ["https://example.org/a"] });
    render(<NodeGraphFacts nodeId="a" />);
    expect(factRows()[0]).toEqual(["number of links", "2"]);
  });

  it("shows nothing for a node with no facts", () => {
    sceneOf();
    const { container } = render(<NodeGraphFacts nodeId="nowhere" />);
    expect(container.textContent).toBe("");
  });
});
