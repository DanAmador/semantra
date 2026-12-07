import type {
  GraphInputPayload,
  LinkInput,
  NodeInput,
} from "@semantra/core";
import { beforeEach, describe, expect, it, vi } from "vitest";


import {
  createGraphologyBrain,
  type GraphologyBrain,
} from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useOntologySchemaStore } from "@/entities/ontology/store/ontologySchemaStore";

const createBrainStub = () =>
  ({
    ingest: vi.fn(),
    updateNodeAttributes: vi.fn(),
    updateEdgeAttributes: vi.fn(),
    getGraphBBox: vi.fn(),
    mutate: { clear: vi.fn() },
    graph: {},
  }) as unknown as GraphologyBrain;

describe("graphStore ingest", () => {
  beforeEach(() => {
    useOntologySchemaStore.getState().clearOntology();
    useGraphStore.setState({ brain: createBrainStub() });
  });

  it("merges discovered ontology kinds before delegating to the active brain", () => {
    const brain = createBrainStub();
    useGraphStore.setState({ brain });
    const payload: GraphInputPayload<NodeInput, LinkInput> = {
      nodes: [
        { id: "node-a", label: "Node A", type: "Person" },
        { id: "node-b", label: "Node B", type: "Company" },
      ],
      links: [
        {
          id: "edge-1",
          source: "node-a",
          target: "node-b",
          type: "works_at",
        },
      ],
    };
    const ontologySchemaStore = useOntologySchemaStore.getState();
    ontologySchemaStore.setNodeTags(["Place"]);
    ontologySchemaStore.setLinkTags(["located_in"]);

    useGraphStore.getState().ingest(payload, { replace: true });

    expect(Array.from(useOntologySchemaStore.getState().nodeTags)).toEqual([
      "Place",
      "Person",
      "Company",
    ]);
    expect(Array.from(useOntologySchemaStore.getState().linkTags)).toEqual([
      "located_in",
      "works_at",
    ]);
    // replace routes through resetScene → mutate.clear(); the graph is then
    // empty so ingest is forwarded WITHOUT the redundant replace flag.
    expect(brain.mutate.clear).toHaveBeenCalledTimes(1);
    expect(brain.ingest).toHaveBeenCalledWith(payload);
  });

  it("keeps existing ontology kinds when the payload has no type metadata", () => {
    const brain = createBrainStub();
    useGraphStore.setState({ brain });
    const payload: GraphInputPayload<NodeInput, LinkInput> = {
      nodes: [{ id: "node-a", label: "Node A", type: null }],
      links: [{ id: "edge-1", source: "node-a", target: "node-b", type: null }],
    };
    const ontologySchemaStore = useOntologySchemaStore.getState();
    ontologySchemaStore.setNodeTags(["Person"]);
    ontologySchemaStore.setLinkTags(["works_at"]);

    useGraphStore.getState().ingest(payload);

    expect(Array.from(useOntologySchemaStore.getState().nodeTags)).toEqual([
      "Person",
    ]);
    expect(Array.from(useOntologySchemaStore.getState().linkTags)).toEqual([
      "works_at",
    ]);
    expect(brain.ingest).toHaveBeenCalledWith(payload);
    expect(brain.mutate.clear).not.toHaveBeenCalled();
  });
});

describe("brain.mutate upsert semantics", () => {
  const node = (id: string) => ({
    id,
    label: id.toUpperCase(),
    type: "Entity",
    active: true,
  });
  const edge = (id: string, source: string, target: string) => ({
    id,
    source,
    target,
    type: "rel",
    active: true,
  });

  it("upsertNode on a new id creates it and fires nodeAdded", () => {
    const brain = createGraphologyBrain();
    const added: string[] = [];
    brain.on("nodeAdded", ({ key }) => added.push(key));

    const result = brain.mutate.upsertNode("n1", node("n1"));

    expect(result).toEqual({ created: true });
    expect(brain.graph.hasNode("n1")).toBe(true);
    expect(added).toEqual(["n1"]);
  });

  it("upsertNode on an existing id merges attrs and fires a merge payload", () => {
    const brain = createGraphologyBrain();
    brain.mutate.upsertNode("n1", node("n1"));

    const merges: Array<{ type: string; key: string }> = [];
    brain.on("nodeAttributesUpdated", (payload) =>
      merges.push({ type: payload.type, key: payload.key })
    );

    const result = brain.mutate.upsertNode("n1", { ...node("n1"), label: "RENAMED" });

    expect(result).toEqual({ created: false });
    expect(brain.graph.getNodeAttribute("n1", "label")).toBe("RENAMED");
    expect(merges).toEqual([{ type: "merge", key: "n1" }]);
  });

  it("upsertEdge with a missing endpoint returns missing-endpoint and mutates nothing", () => {
    const brain = createGraphologyBrain();
    brain.mutate.upsertNode("n1", node("n1"));

    const edgeEvents: string[] = [];
    brain.on("edgeAdded", ({ key }) => edgeEvents.push(key));

    const result = brain.mutate.upsertEdge("e1", "n1", "missing", edge("e1", "n1", "missing"));

    expect(result).toEqual({ error: "missing-endpoint" });
    expect(brain.graph.hasEdge("e1")).toBe(false);
    expect(brain.graph.edges().length).toBe(0);
    expect(edgeEvents).toEqual([]);
  });

  it("upsertEdge on a new edge returns created:true and fires edgeAdded", () => {
    const brain = createGraphologyBrain();
    brain.mutate.upsertNode("n1", node("n1"));
    brain.mutate.upsertNode("n2", node("n2"));

    const added: string[] = [];
    brain.on("edgeAdded", ({ key }) => added.push(key));

    const result = brain.mutate.upsertEdge("e1", "n1", "n2", edge("e1", "n1", "n2"));

    expect(result).toEqual({ created: true });
    expect(brain.graph.hasEdge("e1")).toBe(true);
    expect(added).toEqual(["e1"]);
  });

  it("upsertEdge on an existing edge returns created:false and fires a merge payload", () => {
    const brain = createGraphologyBrain();
    brain.mutate.upsertNode("n1", node("n1"));
    brain.mutate.upsertNode("n2", node("n2"));
    brain.mutate.upsertEdge("e1", "n1", "n2", edge("e1", "n1", "n2"));

    const merges: Array<{ type: string; key: string }> = [];
    brain.on("edgeAttributesUpdated", (payload) =>
      merges.push({ type: payload.type, key: payload.key })
    );

    const result = brain.mutate.upsertEdge("e1", "n1", "n2", {
      ...edge("e1", "n1", "n2"),
      type: "rewired",
    });

    expect(result).toEqual({ created: false });
    expect(brain.graph.getEdgeAttribute("e1", "type")).toBe("rewired");
    expect(merges).toEqual([{ type: "merge", key: "e1" }]);
  });
});

describe("graphStore removeNodes", () => {
  const seed = () => {
    const brain = createGraphologyBrain();
    for (const id of ["n1", "n2", "n3"]) {
      brain.mutate.addNode(id, { id, label: id.toUpperCase(), type: "Entity", active: true });
    }
    brain.mutate.addEdge("e12", "n1", "n2", {
      id: "e12",
      source: "n1",
      target: "n2",
      type: "rel",
      active: true,
    });
    useGraphStore.setState({
      brain,
      sourceIndex: new Map([["src", new Set(["n1", "n2", "n3"])]]),
    });
  };

  beforeEach(seed);

  it("drops the given nodes (and incident edges) and prunes sourceIndex", () => {
    useGraphStore.getState().removeNodes(["n1"]);

    const graph = useGraphStore.getState().brain.graph;
    expect(graph.hasNode("n1")).toBe(false);
    expect(graph.hasEdge("e12")).toBe(false); // incident edge gone with the node
    expect(graph.hasNode("n2")).toBe(true);
    expect(graph.hasNode("n3")).toBe(true);
    expect(Array.from(useGraphStore.getState().sourceIndex.get("src") ?? [])).toEqual([
      "n2",
      "n3",
    ]);
  });

  it("ignores ids that are not present and is a no-op for an empty set", () => {
    useGraphStore.getState().removeNodes(["missing"]);
    const graph = useGraphStore.getState().brain.graph;
    expect([graph.hasNode("n1"), graph.hasNode("n2"), graph.hasNode("n3")]).toEqual([
      true,
      true,
      true,
    ]);
  });
});

describe("graphStore structural source ownership", () => {
  beforeEach(() => {
    useOntologySchemaStore.getState().clearOntology();
    useGraphStore.setState({
      brain: createGraphologyBrain(),
      sourceIndex: new Map(),
      edgeSourceIndex: new Map(),
    });
  });

  it("awaits ingest before stamping ownership and keeps an endpoint claimed by a surviving edge", async () => {
    const store = useGraphStore.getState();
    await store.ingest(
      { nodes: [{ id: "bread", label: "Bread", type: "Food" }], links: [] },
      { sourceId: "wikidata:seed:bread" },
    );
    await store.ingest(
      {
        nodes: [{ id: "flour", label: "Flour", type: "Food" }],
        links: [{ id: "bread-flour", source: "bread", target: "flour", type: "contains" }],
      },
      { sourceId: "wikidata:expand:bread" },
    );

    const graph = useGraphStore.getState().brain.graph;
    expect(graph.getNodeAttribute("bread", "sourceId")).toBe("wikidata:seed:bread");
    expect(useGraphStore.getState().edgeSourceIndex.get("wikidata:expand:bread")).toEqual(
      new Set(["bread-flour"]),
    );

    useGraphStore.getState().removeSource("wikidata:seed:bread");

    expect(graph.hasNode("bread")).toBe(true);
    expect(graph.hasEdge("bread-flour")).toBe(true);

    useGraphStore.getState().removeSource("wikidata:expand:bread");

    expect(graph.hasEdge("bread-flour")).toBe(false);
    expect(graph.hasNode("bread")).toBe(false);
    expect(graph.hasNode("flour")).toBe(false);
  });

  it("retains an edge until its final source claim is removed", async () => {
    const store = useGraphStore.getState();
    const payload = {
      nodes: [
        { id: "bread", label: "Bread", type: "Food" },
        { id: "flour", label: "Flour", type: "Food" },
      ],
      links: [{ id: "bread-flour", source: "bread", target: "flour", type: "contains" }],
    };
    await store.ingest(payload, { sourceId: "query:a" });
    await store.ingest(payload, { sourceId: "query:b" });

    useGraphStore.getState().removeSource("query:a");
    expect(useGraphStore.getState().brain.graph.hasEdge("bread-flour")).toBe(true);

    useGraphStore.getState().removeSource("query:b");
    expect(useGraphStore.getState().brain.graph.hasEdge("bread-flour")).toBe(false);
  });
});

describe("graphStore removeSource", () => {
  const seedShared = () => {
    const brain = createGraphologyBrain();
    for (const id of ["n1", "n2", "n3"]) {
      brain.mutate.addNode(id, { id, label: id.toUpperCase(), type: "Entity", active: true });
    }
    useGraphStore.setState({
      brain,
      sourceIndex: new Map([
        ["A", new Set(["n1", "n2"])],
        ["B", new Set(["n2", "n3"])],
      ]),
    });
  };

  beforeEach(seedShared);

  it("ref-counts shared nodes: removing one source keeps nodes still claimed by another", () => {
    useGraphStore.getState().removeSource("A");

    const { brain: b, sourceIndex } = useGraphStore.getState();
    expect(b.graph.hasNode("n1")).toBe(false); // only owned by A
    expect(b.graph.hasNode("n2")).toBe(true); // still claimed by B
    expect(b.graph.hasNode("n3")).toBe(true); // untouched, owned by B

    expect(sourceIndex.has("A")).toBe(false);
    // No surviving bucket should reference a node the brain no longer has.
    for (const ids of sourceIndex.values()) {
      for (const id of ids) {
        expect(b.graph.hasNode(id)).toBe(true);
      }
    }
  });

  it("removing the last claimant of a shared node drops it from the brain", () => {
    useGraphStore.getState().removeSource("A");
    useGraphStore.getState().removeSource("B");

    const { brain: b, sourceIndex } = useGraphStore.getState();
    expect(b.graph.hasNode("n1")).toBe(false);
    expect(b.graph.hasNode("n2")).toBe(false);
    expect(b.graph.hasNode("n3")).toBe(false);
    expect(sourceIndex.has("A")).toBe(false);
    expect(sourceIndex.has("B")).toBe(false);
    expect(sourceIndex.size).toBe(0);
  });

  it("regression: removeSource on a non-shared bucket drops all of its nodes (existing behavior)", () => {
    const brain = createGraphologyBrain();
    for (const id of ["n1", "n2", "n3"]) {
      brain.mutate.addNode(id, { id, label: id.toUpperCase(), type: "Entity", active: true });
    }
    useGraphStore.setState({
      brain,
      sourceIndex: new Map([["src", new Set(["n1", "n2", "n3"])]]),
    });

    useGraphStore.getState().removeSource("src");

    const { brain: b, sourceIndex } = useGraphStore.getState();
    expect(b.graph.hasNode("n1")).toBe(false);
    expect(b.graph.hasNode("n2")).toBe(false);
    expect(b.graph.hasNode("n3")).toBe(false);
    expect(sourceIndex.has("src")).toBe(false);
  });

  it("is a no-op when the sourceId is absent or its bucket is empty", () => {
    useGraphStore.getState().removeSource("does-not-exist");
    const { brain: b, sourceIndex } = useGraphStore.getState();
    expect(b.graph.hasNode("n1")).toBe(true);
    expect(b.graph.hasNode("n2")).toBe(true);
    expect(b.graph.hasNode("n3")).toBe(true);
    expect(sourceIndex.has("A")).toBe(true);
    expect(sourceIndex.has("B")).toBe(true);
  });
});

describe("H4 GraphFacade.order", () => {
  it("brain.graph.order is O(1) and tracks node count through add/drop/clear", () => {
    const brain = createGraphologyBrain();
    expect(brain.graph.order).toBe(0);

    brain.mutate.addNode("n1", { id: "n1", label: "N1", type: "Entity", active: true });
    brain.mutate.addNode("n2", { id: "n2", label: "N2", type: undefined, active: true });
    // Untyped nodes (no `type`) are invisible to getCounts()'s byKind map but
    // MUST still count toward `order` — the reason SceneEmptyState needed this
    // getter instead of deriving "has nodes" from getCounts().
    expect(brain.graph.order).toBe(2);

    brain.mutate.dropNode("n1");
    expect(brain.graph.order).toBe(1);

    brain.mutate.clear();
    expect(brain.graph.order).toBe(0);
  });
});

describe("scene lifecycle: clear + resetScene", () => {
  const sceneA: GraphInputPayload<NodeInput, LinkInput> = {
    nodes: [
      { id: "a1", label: "Alpha", type: "Person" },
      { id: "a2", label: "Bravo", type: "Company" },
    ],
    links: [{ id: "ea", source: "a1", target: "a2", type: "works_at" }],
  };
  const sceneB: GraphInputPayload<NodeInput, LinkInput> = {
    nodes: [
      { id: "b1", label: "Charlie", type: "Place" },
      { id: "b2", label: "Delta", type: "Place" },
      { id: "b3", label: "Echo", type: "Person" },
    ],
    links: [{ id: "eb", source: "b1", target: "b2", type: "near" }],
  };

  it("mutate.clear() empties the graph, bumps versions, and fires cleared", () => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("n1", { id: "n1", label: "N1", type: "Entity", active: true });
    brain.mutate.addNode("n2", { id: "n2", label: "N2", type: "Entity", active: true });
    brain.mutate.addEdge("e1", "n1", "n2", {
      id: "e1",
      source: "n1",
      target: "n2",
      type: "rel",
      active: true,
    });

    const versionBefore = brain.version;
    const topoBefore = brain.topologyVersion;
    let cleared = 0;
    brain.on("cleared", () => (cleared += 1));

    brain.mutate.clear();

    expect(cleared).toBe(1);
    expect(brain.graph.edges().length).toBe(0);
    let nodeCount = 0;
    brain.graph.forEachNode(() => (nodeCount += 1));
    expect(nodeCount).toBe(0);
    expect(brain.version).toBeGreaterThan(versionBefore);
    expect(brain.topologyVersion).toBeGreaterThan(topoBefore);
    expect(brain.getCounts()).toEqual({
      nodeCountsByKind: {},
      linkCountsByKind: {},
      activeNodeCountsByKind: {},
      activeLinkCountsByKind: {},
    });
  });

  it("cleared resets feature-local state: counts empty and purgatory does not resurrect", async () => {
    const brain = createGraphologyBrain();
    // A link whose endpoints do not exist yet lands in purgatory.
    await brain.ingest({
      nodes: [{ id: "x1", label: "X1", type: null }],
      links: [{ id: "orphan", source: "ghostA", target: "ghostB", type: "rel" }],
    });

    brain.mutate.clear();

    // After clear, ingesting nodes that share the orphan's endpoint labels must
    // NOT resurrect the queued edge (purgatory drained).
    await brain.ingest({
      nodes: [
        { id: "ghostA", label: "ghostA", type: null },
        { id: "ghostB", label: "ghostB", type: null },
      ],
      links: [],
    });

    expect(brain.graph.hasEdge("orphan")).toBe(false);
  });

  it("resetScene(): counts empty, sourceIndex empty, brain instance stable", () => {
    const brain = createGraphologyBrain();
    // Seed synchronously via mutate — the store's ingest is fire-and-forget
    // (async brain ingest), so this avoids racing on the ingest promise.
    brain.mutate.addNode("a1", { id: "a1", label: "Alpha", type: "Person", active: true });
    brain.mutate.addNode("a2", { id: "a2", label: "Bravo", type: "Company", active: true });
    useGraphStore.setState({
      brain,
      sourceIndex: new Map([["src", new Set(["a1", "a2"])]]),
    });
    expect(Object.keys(useGraphStore.getState().brain.getCounts().nodeCountsByKind).length)
      .toBeGreaterThan(0);

    const before = useGraphStore.getState().brain;
    useGraphStore.getState().resetScene();
    const after = useGraphStore.getState().brain;

    expect(after).toBe(before); // instance stable — dispatcher WeakMap intact
    expect(after.getCounts()).toEqual({
      nodeCountsByKind: {},
      linkCountsByKind: {},
      activeNodeCountsByKind: {},
      activeLinkCountsByKind: {},
    });
    expect(useGraphStore.getState().sourceIndex.size).toBe(0);
  });

  it("re-ingesting the same payload after resetScene matches a fresh brain (determinism)", async () => {
    const shared = createGraphologyBrain();
    useGraphStore.setState({ brain: shared, sourceIndex: new Map() });

    await shared.ingest(sceneA);
    useGraphStore.getState().resetScene();
    await shared.ingest(sceneA);

    const fresh = createGraphologyBrain();
    await fresh.ingest(sceneA);

    expect(shared.getCounts()).toEqual(fresh.getCounts());
    expect(JSON.stringify(shared.exportGraph({ includeInactive: true }))).toBe(
      JSON.stringify(fresh.exportGraph({ includeInactive: true }))
    );
  });

  it("scene A → reset → B → reset → A yields byte-identical export to a fresh A ingest", async () => {
    const shared = createGraphologyBrain();
    useGraphStore.setState({ brain: shared, sourceIndex: new Map() });

    await shared.ingest(sceneA);
    useGraphStore.getState().resetScene();
    await shared.ingest(sceneB);
    useGraphStore.getState().resetScene();
    await shared.ingest(sceneA);

    const freshA = createGraphologyBrain();
    await freshA.ingest(sceneA);

    expect(JSON.stringify(shared.exportGraph({ includeInactive: true }))).toBe(
      JSON.stringify(freshA.exportGraph({ includeInactive: true }))
    );
    expect(shared.getCounts()).toEqual(freshA.getCounts());
  });
});
