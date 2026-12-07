import type { GraphPayload } from "@semantra/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  fetchCollectionGraph: vi.fn(),
  fetchNeighbours: vi.fn(),
  searchCollection: vi.fn(),
}));
vi.mock("./api", () => api);

import { TRUSTGRAPH_COLLECTION_PROPERTY, trustgraphConnector } from "./connector";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import { useGraphStore } from "@/entities/brain/store";
import type { RemoteOperation, RemoteQueryPlan } from "@/entities/query/model/remoteQuery";

/**
 * The live TrustGraph code connector (docs/plans/trustgraph-connector.md): what it owns, what it
 * answers, and that every answer is the server's, read through `./api`.
 */

const COLLECTION = "field-notes";

const planOn = (operation: RemoteOperation): RemoteQueryPlan => ({
  kind: "remote",
  connectorId: "trustgraph",
  sourceId: COLLECTION,
  sourceName: "Field notes",
  operation,
});

const inCollection = { [TRUSTGRAPH_COLLECTION_PROPERTY]: COLLECTION };

/** Two entities and the relation between them, as the server's graph projection returns them. */
const GRAPH: GraphPayload = {
  nodes: [
    { id: "tg:ada", label: "Ada Lovelace", type: "Person", properties: inCollection },
    { id: "tg:engine", label: "Analytical Engine", type: "Machine", properties: inCollection },
  ],
  links: [{ id: "tg:ada|wrote about|tg:engine", source: "tg:ada", target: "tg:engine", type: "wrote about" }],
};

const node = (properties: Record<string, unknown> | undefined): BrainNodeAttributes =>
  ({ id: "n", label: "N", ...(properties ? { properties } : {}) }) as unknown as BrainNodeAttributes;

const signal = new AbortController().signal;
const SOURCE = { sourceId: COLLECTION, sourceName: "Field notes" };

beforeEach(() => {
  vi.clearAllMocks();
  useGraphStore.setState({ brain: createGraphologyBrain(), sourceIndex: new Map() });
});

describe("trustgraphConnector ownership", () => {
  it("owns a node only when it carries the collection it came from", () => {
    expect(trustgraphConnector.ownsNode(node(inCollection))).toBe(true);
    expect(trustgraphConnector.ownsNode(node(undefined))).toBe(false);
    expect(trustgraphConnector.ownsNode(node({}))).toBe(false);
    expect(trustgraphConnector.ownsNode(node({ [TRUSTGRAPH_COLLECTION_PROPERTY]: "" }))).toBe(false);
    expect(trustgraphConnector.ownsNode(node({ [TRUSTGRAPH_COLLECTION_PROPERTY]: 7 }))).toBe(false);
    expect(trustgraphConnector.ownsNode(node({ wikidataId: "Q7259" }))).toBe(false);
  });

  it("carries out load, lookup and semantic, and nothing else", () => {
    const kinds: RemoteOperation["kind"][] = ["load", "lookup", "semantic", "path", "match", "expand"];
    expect(kinds.filter((kind) => trustgraphConnector.supportsRemoteOperation(kind))).toEqual(["load", "lookup", "semantic"]);
  });
});

describe("trustgraphConnector.executeRemoteQuery", () => {
  it("loads the collection's graph from the server, partitioned by what the Scene already holds", async () => {
    api.fetchCollectionGraph.mockResolvedValue(GRAPH);
    useGraphStore.getState().brain.mutate.addNode("tg:ada", { id: "tg:ada", label: "Ada Lovelace" });

    const result = await trustgraphConnector.executeRemoteQuery(planOn({ kind: "load" }), { signal });

    expect(api.fetchCollectionGraph).toHaveBeenCalledWith(COLLECTION, signal);
    expect(result.descriptor).toEqual({ id: COLLECTION, plan: planOn({ kind: "load" }) });
    expect(result.payload.nodes.map((n) => [n.id, n.label, n.type, n.properties])).toEqual([
      ["tg:ada", "Ada Lovelace", "Person", inCollection],
      ["tg:engine", "Analytical Engine", "Machine", inCollection],
    ]);
    expect(result.payload.links.map((l) => [l.source, l.target, l.type])).toEqual([["tg:ada", "tg:engine", "wrote about"]]);
    expect(result.inSceneIds).toEqual(new Set(["tg:ada"]));
    expect(result.materializableIds).toEqual(new Set(["tg:engine"]));
  });

  it("looks a node up through the neighbours route, with the operation's depth, direction and limit", async () => {
    api.fetchNeighbours.mockResolvedValue(GRAPH);
    const operation: RemoteOperation = {
      kind: "lookup",
      entity: { id: "tg:ada", label: "Ada Lovelace" },
      depth: 1,
      direction: "out",
      limit: 25,
    };

    const result = await trustgraphConnector.executeRemoteQuery(planOn(operation), { signal });

    expect(api.fetchNeighbours).toHaveBeenCalledWith(COLLECTION, { node: "tg:ada", depth: 1, direction: "out", limit: 25 }, signal);
    expect(api.fetchCollectionGraph).not.toHaveBeenCalled();
    expect(result.payload.nodes.map((n) => n.id)).toEqual(["tg:ada", "tg:engine"]);
    expect(result.inSceneIds).toEqual(new Set());
    expect(result.materializableIds).toEqual(new Set(["tg:ada", "tg:engine"]));
  });

  it("says plainly what it does not answer", async () => {
    await expect(
      trustgraphConnector.executeRemoteQuery(
        planOn({ kind: "path", sources: [{ id: "tg:ada", label: "Ada" }], targets: [{ id: "tg:engine", label: "Engine" }] }),
      ),
    ).rejects.toThrow('TrustGraph does not answer "path" yet.');
    expect(api.fetchCollectionGraph).not.toHaveBeenCalled();
  });
});

describe("trustgraphConnector.searchEntities", () => {
  it("offers each name hit as a lookup in the bound collection", async () => {
    api.searchCollection.mockResolvedValue([
      { nodeId: "tg:ada", label: "Ada Lovelace", description: "Mathematician", score: 1 },
      { nodeId: "tg:engine", label: "Analytical Engine", score: 0.5 },
    ]);

    const candidates = await trustgraphConnector.searchEntities({ query: "ada", signal, source: SOURCE });

    expect(api.searchCollection).toHaveBeenCalledWith(COLLECTION, { q: "ada", by: "name", limit: 6 }, signal);
    expect(candidates.map((c) => [c.label, c.hint])).toEqual([
      ["Ada Lovelace", "Mathematician"],
      ["Analytical Engine", "From Field notes"],
    ]);
    const [first] = candidates;
    expect(first.chips).toEqual([{ kind: "source", label: "Field notes" }]);
    const command = first.commands[0];
    expect(command.family).toBe("remote");
    const plan = command.family === "remote" ? command.proposal.plan : undefined;
    expect(plan).toMatchObject({
      connectorId: "trustgraph",
      sourceId: COLLECTION,
      sourceName: "Field notes",
      operation: { kind: "lookup", entity: { id: "tg:ada", label: "Ada Lovelace", description: "Mathematician" }, depth: 0 },
    });
  });

  it("asks nothing without a bound collection, or for a query shorter than two letters", async () => {
    expect(await trustgraphConnector.searchEntities({ query: "ada", signal })).toEqual([]);
    expect(await trustgraphConnector.searchEntities({ query: "a", signal, source: SOURCE })).toEqual([]);
    expect(await trustgraphConnector.searchEntities({ query: "  a  ", signal, source: SOURCE })).toEqual([]);
    expect(api.searchCollection).not.toHaveBeenCalled();
  });
});

describe("trustgraphConnector.semanticSearch", () => {
  it("searches the collection by meaning and keeps each hit's node and score", async () => {
    api.searchCollection.mockResolvedValue([
      { nodeId: "tg:engine", label: "Analytical Engine", score: 0.91 },
      { nodeId: "tg:ada", label: "Ada Lovelace", description: "Mathematician", score: 0.42 },
    ]);

    const result = await trustgraphConnector.semanticSearch({
      target: { sourceId: COLLECTION, connectorId: "trustgraph", displayName: "Field notes", ref: {} },
      queryText: "computing machines",
      limit: 10,
      signal,
    });

    expect(api.searchCollection).toHaveBeenCalledWith(COLLECTION, { q: "computing machines", by: "meaning", limit: 10 }, signal);
    expect(result).toEqual({
      matches: [
        { nodeId: "tg:engine", score: 0.91 },
        { nodeId: "tg:ada", score: 0.42 },
      ],
    });
  });
});
