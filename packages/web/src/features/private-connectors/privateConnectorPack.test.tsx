// @vitest-environment jsdom
import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";

import { registerPrivateConnectorPack, type PrivateConnectorPack } from "./privateConnectorPack";

import { connectorEntries } from "@/entities/query/model/connectorEntries";
import { graphFactDefinitions, workOutGraphFacts, type GraphFact } from "@/features/graph-facts/graphFacts";
import { listPanels } from "@/features/scene/dock/panelRegistry";

/**
 * A private Connector's pack registers everything that is only its own, in one step (#192), and
 * until it does none of it is there. A test run loads no pack, so it starts as a public build.
 */

const registered: (() => void)[] = [];

afterEach(() => {
  cleanup();
  for (const takeBack of registered.splice(0)) takeBack();
  vi.unstubAllEnvs();
});

const panelIds = () => listPanels().map((panel) => panel.id);
const BUILT_IN_PANEL_IDS = [
  "node-details",
  "timeline",
  "datasets",
  "connector-library",
  "physics",
  "hierarchy-explorer",
  "graph-changes",
  "seed",
];

describe("a build with no private Connector's pack", () => {
  it("has the official Connectors, the built-in panels, and no private Connector", () => {
    expect(connectorEntries().map(({ id }) => id)).toEqual(["wikidata", "graphify", "corpus", "lean", "obsidian", "github", "trustgraph"]);
    expect(panelIds()).toEqual(BUILT_IN_PANEL_IDS);
    expect(connectorEntries().filter((entry) => entry.kind === "private")).toEqual([]);
  });
});

describe("a pack's own Graph facts (#216)", () => {
  /** A made-up private Connector whose pack declares one Graph fact: whether a node links to nothing. */
  const loose: GraphFact = {
    name: "loose",
    kind: "yes-or-no",
    hint: "whether a node has no links",
    workOut: (graph) => {
      const linked = new Set(graph.links.flatMap((link) => [link.source, link.target]));
      return new Map(graph.nodes.map((node) => [node.id, !linked.has(node.id)]));
    },
  };
  const fakePack: PrivateConnectorPack = {
    connector: {
      id: "made-up-private",
      name: "Workshop",
      kind: "private",
      takes: { kind: "search" },
      working: { by: "fetching", connectorId: "wikidata" },
    },
    graphFacts: [loose],
  };
  const graph = { nodes: [{ id: "a" }, { id: "b" }, { id: "c" }], links: [{ source: "a", target: "b" }] };

  it("are every node's once the pack is registered, beside the built-in ones, and gone when it is taken back", () => {
    expect(graphFactDefinitions().map((fact) => fact.name)).toEqual(["number of links", "role"]);
    registered.push(registerPrivateConnectorPack(fakePack));
    expect(graphFactDefinitions().map((fact) => fact.name)).toEqual(["number of links", "role", "loose"]);
    expect(workOutGraphFacts(graph).of("c")).toEqual({ "number of links": 0, role: "Unlinked", loose: true });
    for (const takeBack of registered.splice(0)) takeBack();
    expect(graphFactDefinitions().map((fact) => fact.name)).toEqual(["number of links", "role"]);
    expect(connectorEntries().map(({ id }) => id)).not.toContain("made-up-private");
  });

  it("a pack whose fact cannot be registered leaves nothing behind", () => {
    const clash: PrivateConnectorPack = { ...fakePack, graphFacts: [loose, { ...loose, name: "number of links" }] };
    expect(() => registerPrivateConnectorPack(clash)).toThrow(/built in/);
    expect(graphFactDefinitions().map((fact) => fact.name)).toEqual(["number of links", "role"]);
    expect(connectorEntries().map(({ id }) => id)).not.toContain("made-up-private");
  });
});
